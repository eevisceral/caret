//! Parakeet TDT ONNX greedy decoder (model layout follows `transcribe-rs`, as used by Handy).

use std::path::Path;
use std::sync::OnceLock;

use ort::session::builder::GraphOptimizationLevel;
use ort::session::Session;
use ort::value::Tensor;
use regex::Regex;

use super::model_paths::{DECODER_NAME, ENCODER_NAME, PREPROCESSOR_NAME, VOCAB_NAME};

/// LSTM decoder hidden and cell state.
type DecoderState = (Vec<f32>, Vec<f32>);

const MAX_TOKENS_PER_STEP: i32 = 10;
const LEADING_SILENCE_MS: u32 = 250;
const SAMPLES_PER_MS: usize = 16; // 16 kHz
const ENCODER_D: i64 = 1024;

struct Vocab {
    tokens: Vec<String>,
    blank_idx: i32,
    vocab_size: usize,
}

impl Vocab {
    fn load(path: &Path) -> Result<Vocab, String> {
        let text = std::fs::read_to_string(path).map_err(|e| e.to_string())?;
        let mut max_id: usize = 0;
        let mut pairs: Vec<(String, usize)> = Vec::new();
        let mut blank: Option<i32> = None;
        for line in text.split('\n') {
            let trimmed = line.trim();
            if trimmed.is_empty() {
                continue;
            }
            let parts: Vec<&str> = trimmed.split_whitespace().collect();
            if parts.len() < 2 {
                continue;
            }
            let token = parts[0].to_string();
            let id: usize = parts[1].parse::<usize>().map_err(|e| e.to_string())?;
            if token == "<blk>" {
                blank = Some(id as i32);
            }
            pairs.push((token, id));
            max_id = max_id.max(id);
        }
        let blank_idx = blank.ok_or_else(|| "vocab: missing <blk>".to_string())?;
        let mut tokens = vec![String::new(); max_id + 1];
        for (tok, id) in pairs {
            const U2581: char = '▁';
            let t = tok.replace(U2581, " ");
            tokens[id] = t;
        }
        let vocab_size = tokens.len();
        Ok(Vocab {
            tokens,
            blank_idx,
            vocab_size,
        })
    }
}

fn prepend_silence(samples: &[f32], ms: u32) -> Vec<f32> {
    let n = (ms as usize) * SAMPLES_PER_MS;
    let mut out = vec![0.0f32; n + samples.len()];
    out[n..].copy_from_slice(samples);
    out
}

/// ONNX Runtime sessions are created once; `transcribe` is not `&mut` on sessions in ort? Actually `run` needs `&mut Session`.
pub struct ParakeetEngine {
    preprocessor: std::sync::Mutex<Session>,
    encoder: std::sync::Mutex<Session>,
    decoder: std::sync::Mutex<Session>,
    vocab: Vocab,
}

impl ParakeetEngine {
    pub fn from_dir(model_dir: &Path) -> Result<Self, String> {
        let opts = |path: &Path| -> Result<Session, String> {
            Session::builder()
                .map_err(|e| e.to_string())?
                .with_optimization_level(GraphOptimizationLevel::Level3)
                .map_err(|e| e.to_string())?
                .with_intra_threads(1)
                .map_err(|e| e.to_string())?
                .commit_from_file(path)
                .map_err(|e| e.to_string())
        };
        let preprocessor = std::sync::Mutex::new(opts(&model_dir.join(PREPROCESSOR_NAME))?);
        let encoder = std::sync::Mutex::new(opts(&model_dir.join(ENCODER_NAME))?);
        let decoder = std::sync::Mutex::new(opts(&model_dir.join(DECODER_NAME))?);
        let vocab = Vocab::load(&model_dir.join(VOCAB_NAME))?;
        Ok(ParakeetEngine {
            preprocessor,
            encoder,
            decoder,
            vocab,
        })
    }

    pub fn transcribe(&self, samples_16k_mono: &[f32]) -> Result<String, String> {
        if samples_16k_mono.is_empty() {
            return Ok(String::new());
        }
        let padded = prepend_silence(samples_16k_mono, LEADING_SILENCE_MS);
        let n = padded.len() as i64;
        let waveforms = Tensor::<f32>::from_array(([1, n], padded)).map_err(|e| e.to_string())?;
        let waveforms_lens =
            Tensor::<i64>::from_array(([1i64], vec![n])).map_err(|e| e.to_string())?;
        let (feat_shape, feat_data, feat_len0) = {
            let mut s = self
                .preprocessor
                .lock()
                .map_err(|_| "lock preprocessor".to_string())?;
            let pre_out = s
                .run(ort::inputs! {
                    "waveforms" => waveforms,
                    "waveforms_lens" => waveforms_lens,
                })
                .map_err(|e| e.to_string())?;
            let feat = pre_out
                .get("features")
                .ok_or_else(|| "preprocessor: missing features".to_string())?;
            let feat_len = pre_out
                .get("features_lens")
                .ok_or_else(|| "preprocessor: missing features_lens".to_string())?;
            let (feat_sh, feat_data) = feat
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?;
            let feat_shape: Vec<i64> = feat_sh.to_vec();
            if feat_shape.len() != 3 {
                return Err("preprocessor: bad features rank".to_string());
            }
            let (feat_len_shape, feat_lens_arr) = feat_len
                .try_extract_tensor::<i64>()
                .map_err(|e| e.to_string())?;
            if feat_len_shape.is_empty() {
                return Err("preprocessor: missing features_lens data".to_string());
            }
            let feat_len0 = feat_lens_arr[0];
            (feat_shape, feat_data.to_vec(), feat_len0)
        };
        let enc_in = Tensor::<f32>::from_array((feat_shape.clone(), feat_data))
            .map_err(|e| e.to_string())?;
        let enc_in_len =
            Tensor::<i64>::from_array(([1i64], vec![feat_len0])).map_err(|e| e.to_string())?;
        let (enc_shape, enc_raw, enc_lens) = {
            let mut s = self
                .encoder
                .lock()
                .map_err(|_| "lock encoder".to_string())?;
            let enc_out = s
                .run(ort::inputs! {
                    "audio_signal" => enc_in,
                    "length" => enc_in_len,
                })
                .map_err(|e| e.to_string())?;
            let out_val = enc_out
                .get("outputs")
                .ok_or_else(|| "encoder: missing outputs".to_string())?;
            let enc_len_val = enc_out
                .get("encoded_lengths")
                .ok_or_else(|| "encoder: missing encoded_lengths".to_string())?;
            let (enc_sh, enc_sl) = out_val
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?;
            let enc_shape: Vec<i64> = enc_sh.to_vec();
            if enc_shape.len() != 3 || enc_shape[0] != 1 || enc_shape[1] != ENCODER_D {
                return Err("encoder: unexpected output shape".to_string());
            }
            let enc_lens = enc_len_val
                .try_extract_tensor::<i64>()
                .map_err(|e| e.to_string())?
                .1
                .to_vec();
            (enc_shape, enc_sl.to_vec(), enc_lens)
        };
        let big_t = enc_shape[2] as usize;
        let enc_t = enc_lens[0] as usize;
        let use_t = enc_t.min(big_t);
        let (token_ids, timestamps) = self.decode_sequence(&enc_raw, big_t, use_t)?;
        decode_tokens(
            &self.vocab.tokens,
            self.vocab.vocab_size,
            &token_ids,
            &timestamps,
        )
    }

    fn decode_sequence(
        &self,
        encoder_raw: &[f32],
        big_t: usize,
        encodings_len: usize,
    ) -> Result<(Vec<i32>, Vec<usize>), String> {
        let mut prev_state = self.create_decoder_state()?;
        let mut tokens: Vec<i32> = Vec::new();
        let mut timestamps: Vec<usize> = Vec::new();
        let mut t: usize = 0;
        let mut emitted: i32 = 0;
        let blank = self.vocab.blank_idx;
        let vocab_size = self.vocab.vocab_size;
        while t < encodings_len {
            let base = t;
            let mut enc_step = vec![0.0f32; ENCODER_D as usize];
            for c in 0..(ENCODER_D as usize) {
                enc_step[c] = encoder_raw[c * big_t + base];
            }
            let (probs, new_state) =
                self.decode_step(&tokens, &prev_state, &enc_step, blank, vocab_size)?;
            let cap = vocab_size.min(probs.len());
            let mut best_idx = 0;
            let mut best_val = probs[0];
            for (i, &p) in probs.iter().enumerate().take(cap).skip(1) {
                if p > best_val {
                    best_val = p;
                    best_idx = i;
                }
            }
            let token = best_idx as i32;
            if token != blank {
                prev_state = new_state;
                tokens.push(token);
                timestamps.push(t);
                emitted += 1;
            }
            if token == blank || emitted == MAX_TOKENS_PER_STEP {
                t += 1;
                emitted = 0;
            }
        }
        Ok((tokens, timestamps))
    }

    fn create_decoder_state(&self) -> Result<DecoderState, String> {
        let count = 2 * 640; // layers × batch (1) × hidden
        Ok((vec![0.0f32; count], vec![0.0f32; count]))
    }

    fn decode_step(
        &self,
        prev_tokens: &[i32],
        prev_state: &DecoderState,
        encoder_step: &[f32],
        blank: i32,
        vocab_size: usize,
    ) -> Result<(Vec<f32>, DecoderState), String> {
        let target_tok = *prev_tokens.last().unwrap_or(&blank);
        let enc3d = Tensor::<f32>::from_array(([1i64, ENCODER_D, 1], encoder_step.to_vec()))
            .map_err(|e| e.to_string())?;
        let targets = Tensor::<i32>::from_array(([1i64, 1i64], vec![target_tok]))
            .map_err(|e| e.to_string())?;
        let target_len = Tensor::<i32>::from_array(([1i64], vec![1])).map_err(|e| e.to_string())?;
        let in1 = Tensor::<f32>::from_array(([2i64, 1, 640], prev_state.0.clone()))
            .map_err(|e| e.to_string())?;
        let in2 = Tensor::<f32>::from_array(([2i64, 1, 640], prev_state.1.clone()))
            .map_err(|e| e.to_string())?;
        let (logits, s1, s2) = {
            let mut s = self
                .decoder
                .lock()
                .map_err(|_| "lock decoder".to_string())?;
            let dec_out = s
                .run(ort::inputs! {
                    "encoder_outputs" => enc3d,
                    "targets" => targets,
                    "target_length" => target_len,
                    "input_states_1" => in1,
                    "input_states_2" => in2,
                })
                .map_err(|e| e.to_string())?;
            let logits_val = dec_out
                .get("outputs")
                .ok_or_else(|| "decoder: missing outputs".to_string())?;
            let s1_val = dec_out
                .get("output_states_1")
                .ok_or_else(|| "decoder: missing output_states_1".to_string())?;
            let s2_val = dec_out
                .get("output_states_2")
                .ok_or_else(|| "decoder: missing output_states_2".to_string())?;
            let (_logits_shape, logits_full) = logits_val
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?;
            let cap = vocab_size.min(logits_full.len());
            let mut logits: Vec<f32> = logits_full.iter().take(cap).copied().collect();
            if logits.len() < vocab_size {
                logits.resize(vocab_size, 0.0);
            } else {
                logits.truncate(vocab_size);
            }
            let s1 = s1_val
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?
                .1
                .to_vec();
            let s2 = s2_val
                .try_extract_tensor::<f32>()
                .map_err(|e| e.to_string())?
                .1
                .to_vec();
            (logits, s1, s2)
        };
        Ok((logits, (s1, s2)))
    }
}

fn decode_tokens(
    vocab: &[String],
    vocab_size: usize,
    tokens: &[i32],
    _timestamps: &[usize],
) -> Result<String, String> {
    let mut pieces: Vec<String> = Vec::new();
    for id in tokens {
        let i = *id as usize;
        if i < vocab_size && i < vocab.len() {
            pieces.push(vocab[i].clone());
        }
    }
    let joined = pieces.join("");
    apply_space_regex(&joined)
}

/// Mirrors Swift `DECODE_SPACE_RE` / `transcribe_rs::onnx::parakeet`.
fn apply_space_regex(s: &str) -> Result<String, String> {
    static RE: OnceLock<Regex> = OnceLock::new();
    let re = RE.get_or_init(|| Regex::new(r"\A\s|\s\B|( )\b").expect("parakeet space regex"));
    let mut out = s.to_string();
    let matches: Vec<_> = re
        .find_iter(s)
        .map(|m| (m.start(), m.end(), m.as_str().to_string()))
        .collect();
    for (st, en, mstr) in matches.into_iter().rev() {
        let rep = if mstr == " " { " " } else { "" };
        out = format!("{}{}{}", &out[..st], rep, &out[en..]);
    }
    Ok(out)
}

#[cfg(test)]
mod tests {
    use super::apply_space_regex;
    #[test]
    fn space_regex_smoke() {
        let _ = apply_space_regex("hello  world");
    }
}
