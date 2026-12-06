import { useEffect, useState } from "react";

import type { CheckInfo } from "../protocol.js";
import type { Api } from "./api.js";
import type { Controls } from "./App.js";
import { since, tildify } from "./format.js";
import { Icon } from "./icons.js";

export function CheckPanel({ api, file, controls, close }: { api: Api; file: string; controls: Controls; close: () => void }) {
  const [check, setCheck] = useState<CheckInfo | null>();
  const [busy, setBusy] = useState(false);

  const load = () =>
    void api
      .check(file)
      .then(setCheck)
      .catch(() => setCheck(null));

  useEffect(load, [api, file]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);

  const trust = () => {
    if (!check?.hash) return;
    setBusy(true);
    controls.act({ kind: "trust", file: check.file, hash: check.hash }, (answer) => {
      setBusy(false);
      if (answer.ok) close();
      else load();
    });
  };

  const counts = check ? (["error", "warning", "note"] as const).map((level) => check.diagnostics.filter((entry) => entry.level === level).length) : [0, 0, 0];

  return (
    <div className="scrim" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <div className="modal wide" role="dialog" aria-label="Check">
        {check === undefined ? (
          <p>Reading the file</p>
        ) : check === null ? (
          <p>That workspace isn't there any more.</p>
        ) : (
          <>
            <h2>Check {check.name}</h2>
            <p className="sub mono">{tildify(check.file)}</p>

            <div className="check-summary">
              <span className={counts[0] ? "status-failed" : "status-ok"}>
                <Icon name={counts[0] ? "failed" : "ok"} size={14} />
                {counts[0] ? `${counts[0]} error${counts[0] === 1 ? "" : "s"}` : "No errors"}
              </span>
              {counts[1] ? (
                <span className="warning">
                  <Icon name="warning" size={14} />
                  {counts[1]} warning{counts[1] === 1 ? "" : "s"}
                </span>
              ) : null}
              <span className="secondary">
                <Icon name="trust" size={14} />
                {check.personal ? "Personal: always yours to run" : check.trust === "trusted" ? "Trusted" : check.trust === "stale" ? "Changed since you trusted it" : "Not trusted yet"}
              </span>
            </div>

            {check.diagnostics.length > 0 ? (
              <div className="check-block">
                {check.diagnostics.map((entry, at) => (
                  <div key={at} className="diagnostic">
                    <Icon name={entry.level === "error" ? "failed" : entry.level === "warning" ? "warning" : "note"} size={14} className={entry.level === "error" ? "status-failed" : entry.level === "warning" ? "warning" : "dimmed"} />
                    <span>
                      <span className="mono dimmed">{entry.at}</span> {entry.message}
                    </span>
                  </div>
                ))}
              </div>
            ) : null}

            {check.changes ? (
              <div className="check-block">
                <div className="section-title">Changed since you trusted it {since(check.changes.trustedAt)}</div>
                {check.changes.files.map((change) => (
                  <div key={change.file} className="diff">
                    <div className="mono dimmed">{tildify(change.file)}</div>
                    <pre>
                      {change.lines
                        .filter((line) => line.kind !== "same")
                        .map((line, at) => (
                          <div key={at} className={line.kind}>
                            {line.kind === "added" ? "+ " : "- "}
                            {line.text}
                          </div>
                        ))}
                    </pre>
                  </div>
                ))}
              </div>
            ) : null}

            {check.withheld.length > 0 ? (
              <div className="check-block">
                <div className="section-title">Trusting it lets these run</div>
                {check.withheld.map((entry, at) => (
                  <div key={at} className="withheld">
                    <span className="secondary">{entry.label}</span>
                    <code>{entry.value}</code>
                    {entry.cwd ? <span className="dimmed mono">in {tildify(entry.cwd)}</span> : null}
                    {entry.reason ? <span className="dimmed">{entry.reason}</span> : null}
                  </div>
                ))}
              </div>
            ) : null}

            {check.whyNot ? <p className="why-not">{check.whyNot}</p> : null}

            <div className="actions">
              <button className="button" onClick={close}>
                Close
              </button>
              {check.canTrust ? (
                <button className="button primary" disabled={busy} onClick={trust}>
                  <Icon name="trust" size={14} />
                  Trust these commands
                </button>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
