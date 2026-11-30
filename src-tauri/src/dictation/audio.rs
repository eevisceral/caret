//! Microphone capture via cpal → 16 kHz mono `f32`.

use std::sync::{Arc, Mutex};

use cpal::traits::{DeviceTrait, HostTrait, StreamTrait};

const TARGET_RATE: f32 = 16_000.0;

pub struct AudioCapture {
    buffer: Arc<Mutex<Vec<f32>>>,
    stream: Option<cpal::Stream>,
    sample_rate: u32,
}

impl AudioCapture {
    pub fn start() -> Result<Self, String> {
        let host = cpal::default_host();
        let device = host
            .default_input_device()
            .ok_or_else(|| "No input device available".to_string())?;
        let config = device.default_input_config().map_err(|e| e.to_string())?;
        let sample_format = config.sample_format();
        let sample_rate = config.sample_rate().0;
        let channels = config.channels() as usize;
        let buffer = Arc::new(Mutex::new(Vec::<f32>::new()));
        let err_fn = |e| tracing::warn!(target: "caret::dictation", "cpal: {}", e);
        let stream = match sample_format {
            cpal::SampleFormat::F32 => {
                let b = Arc::clone(&buffer);
                build_input_f32(&device, &config.into(), channels, b, err_fn)?
            }
            cpal::SampleFormat::I16 => {
                let b = Arc::clone(&buffer);
                build_input_i16(&device, &config.into(), channels, b, err_fn)?
            }
            other => {
                return Err(format!("Unsupported mic sample format: {other}"));
            }
        };
        stream.play().map_err(|e| e.to_string())?;
        Ok(Self {
            buffer,
            stream: Some(stream),
            sample_rate,
        })
    }

    /// Cloned handle to the live capture buffer (for RMS / level metering while recording).
    pub fn monitor_buffer(&self) -> Arc<Mutex<Vec<f32>>> {
        Arc::clone(&self.buffer)
    }

    /// Stop the stream, resample to 16 kHz mono, and return samples.
    pub fn stop_and_take(mut self) -> Result<Vec<f32>, String> {
        if let Some(s) = self.stream.take() {
            drop(s);
        }
        let raw = {
            let mut g = self
                .buffer
                .lock()
                .map_err(|_| "audio buffer lock poisoned".to_string())?;
            std::mem::take(&mut *g)
        };
        if raw.is_empty() {
            return Ok(vec![]);
        }
        if self.sample_rate == 16_000 {
            return Ok(raw);
        }
        Ok(linear_resample_to_16k(&raw, self.sample_rate))
    }
}

fn build_input_f32(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    ch: usize,
    buf: Arc<Mutex<Vec<f32>>>,
    err: impl Fn(cpal::StreamError) + Send + 'static,
) -> Result<cpal::Stream, String> {
    let channels = ch.max(1);
    device
        .build_input_stream(
            config,
            move |data: &[f32], _| {
                if let Ok(mut w) = buf.lock() {
                    for frame in data.chunks(channels) {
                        let s: f32 = frame.iter().copied().sum::<f32>() / (channels as f32);
                        w.push(s);
                    }
                }
            },
            err,
            None,
        )
        .map_err(|e| e.to_string())
}

fn build_input_i16(
    device: &cpal::Device,
    config: &cpal::StreamConfig,
    ch: usize,
    buf: Arc<Mutex<Vec<f32>>>,
    err: impl Fn(cpal::StreamError) + Send + 'static,
) -> Result<cpal::Stream, String> {
    let channels = ch.max(1);
    device
        .build_input_stream(
            config,
            move |data: &[i16], _| {
                if let Ok(mut w) = buf.lock() {
                    for frame in data.chunks(channels) {
                        let s: f32 = frame.iter().map(|&x| x as f32 / 32768.0).sum::<f32>()
                            / (channels as f32);
                        w.push(s);
                    }
                }
            },
            err,
            None,
        )
        .map_err(|e| e.to_string())
}

/// Linear interpolation to 16 kHz mono (good enough for Parakeet input).
fn linear_resample_to_16k(samples: &[f32], in_rate: u32) -> Vec<f32> {
    if in_rate == 0 || samples.is_empty() {
        return vec![];
    }
    let in_r = in_rate as f32;
    let out_n = ((samples.len() as f32) * TARGET_RATE / in_r).ceil() as usize;
    if out_n == 0 {
        return vec![];
    }
    let mut out = Vec::with_capacity(out_n);
    for i in 0..out_n {
        let src = (i as f32) * in_r / TARGET_RATE;
        let idx = src.floor() as usize;
        let frac = src - idx as f32;
        let a = samples.get(idx).copied().unwrap_or(0.0);
        let b = samples.get(idx.saturating_add(1)).copied().unwrap_or(a);
        out.push(a + (b - a) * frac);
    }
    out
}
