import { useEffect, useState } from "react";
import { getVersion } from "@tauri-apps/api/app";
import { openUrl } from "@tauri-apps/plugin-opener";
import { CARET_APP_ICON_URL } from "../branding/caretAssets";

const GITHUB_URL = "https://github.com/eevisceral/caret";
const UPSTREAM_URL = "https://github.com/Dimillian/CodexMonitor";

export function AboutView() {
  const [version, setVersion] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getVersion()
      .then((value) => {
        if (active) {
          setVersion(value);
        }
      })
      .catch(() => {
        if (active) {
          setVersion(null);
        }
      });
    return () => {
      active = false;
    };
  }, []);

  return (
    <div className="about">
      <div className="about-card">
        <div className="about-header">
          <img
            className="about-icon"
            src={CARET_APP_ICON_URL}
            alt="Caret"
            decoding="async"
            draggable={false}
          />
        </div>
        <div className="about-version">
          {version ? `Version ${version}` : "Version —"}
        </div>
        <div className="about-divider" />
        <div className="about-links">
          <button
            type="button"
            className="about-link"
            onClick={() => openUrl(GITHUB_URL)}
          >
            GitHub
          </button>
          <span className="about-link-sep">|</span>
          <button
            type="button"
            className="about-link"
            onClick={() => openUrl(UPSTREAM_URL)}
          >
            Based on CodexMonitor
          </button>
        </div>
        <p className="about-credits">
          Map tile art: Kenney{" "}
          <em>Monochrome Pirates</em> (CC0).
        </p>
      </div>
    </div>
  );
}
