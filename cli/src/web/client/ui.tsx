import { type ReactNode, useEffect, useRef, useState } from "react";

import { Icon, type IconName } from "./icons.js";

export function Modal({ title, close, children, wide = false, bare = false }: { title: string; close: () => void; children: ReactNode; wide?: boolean; bare?: boolean }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") close();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [close]);
  return (
    <div className="scrim" onMouseDown={(event) => event.target === event.currentTarget && close()}>
      <div className={`modal ${wide ? "wide" : ""} ${bare ? "bare" : ""}`} role="dialog" aria-label={title}>
        {bare ? null : (
          <div className="modal-head">
            <h2>{title}</h2>
            <button type="button" className="ghost small modal-close" title="Close" aria-label="Close" onClick={close}>
              <Icon name="close" size={16} />
            </button>
          </div>
        )}
        {children}
      </div>
    </div>
  );
}

export function Field({ label, hint, error, children }: { label: string; hint?: string | undefined; error?: string | undefined; children: ReactNode }) {
  return (
    <label className={`field ${error ? "has-error" : ""}`}>
      <span className="field-label">
        {label}
        {hint ? <Hint text={hint} /> : null}
      </span>
      {children}
      {error ? <span className="field-error">{error}</span> : null}
    </label>
  );
}

export function Hint({ text }: { text: string }) {
  return (
    <span className="hint-tip" tabIndex={0} role="note" aria-label={text} data-tip={text} onClick={(event) => event.preventDefault()}>
      <Icon name="note" size={13} />
    </span>
  );
}

export function Confirm({
  title,
  text,
  details,
  action,
  danger = false,
  typed,
  close,
  confirm,
}: {
  title: string;
  text: ReactNode;
  details?: ReactNode;
  action: string;
  danger?: boolean;
  typed?: string;
  close: () => void;
  confirm: () => void;
}) {
  const [value, setValue] = useState("");
  const ready = typed === undefined || value.trim() === typed;
  return (
    <Modal title={title} close={close} bare>
      <form
        onSubmit={(event) => {
          event.preventDefault();
          if (!ready) return;
          close();
          confirm();
        }}
      >
        <div className="confirm-body">
          <span className={`confirm-mark ${danger ? "danger" : ""}`} aria-hidden="true">
            <Icon name={danger ? "remove" : "note"} size={18} />
          </span>
          <div className="confirm-main">
            <h2>{title}</h2>
            <div className="confirm-text">{text}</div>
            {details ? <div className="confirm-details">{details}</div> : null}
            {typed !== undefined ? (
              <Field label={`Type ${typed} to confirm`}>
                <input autoComplete="off" data-1p-ignore autoFocus value={value} onChange={(event) => setValue(event.target.value)} />
              </Field>
            ) : null}
          </div>
        </div>
        <div className="confirm-actions">
          <button type="button" className="button" autoFocus={typed === undefined} onClick={close}>
            Cancel
          </button>
          <button type="submit" className={`button ${danger ? "danger-solid" : "primary"}`} disabled={!ready}>
            {action}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export function Empty({ icon, title, text, children, compact = false }: { icon: IconName; title: string; text?: ReactNode; children?: ReactNode; compact?: boolean }) {
  return (
    <div className={`empty-state ${compact ? "compact" : ""}`}>
      <div className="empty-media" aria-hidden="true">
        <span className="empty-fan left" />
        <span className="empty-fan right" />
        <span className="empty-tile">
          <Icon name={icon} size={18} />
        </span>
      </div>
      <div className="empty-title">{title}</div>
      {text ? <div className="empty-text">{text}</div> : null}
      {children ? <div className="empty-actions">{children}</div> : null}
    </div>
  );
}

export function CopyButton({ text, title = "Copy" }: { text: string; title?: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      className="ghost small"
      title={title}
      aria-label={title}
      onClick={(event) => {
        event.stopPropagation();
        void navigator.clipboard?.writeText(text).then(() => {
          setDone(true);
          window.setTimeout(() => setDone(false), 1200);
        });
      }}
    >
      <Icon name={done ? "done" : "copy"} size={14} />
    </button>
  );
}

export function EmojiButton({ value, pick, size = 20, fallback }: { value: string; pick: (emoji: string) => void; size?: number; fallback: ReactNode }) {
  const [at, setAt] = useState<{ top: number; left: number }>();
  const button = useRef<HTMLButtonElement>(null);
  const host = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!at || !host.current) return;
    const element = host.current;
    let alive = true;
    void Promise.all([import("emoji-mart"), import("@emoji-mart/data")]).then(([{ Picker }, data]) => {
      if (!alive) return;
      const picker = new Picker({
        data: data.default ?? data,
        set: "native",
        theme: document.documentElement.dataset["theme"] === "dark" ? "dark" : "light",
        previewPosition: "none",
        skinTonePosition: "search",
        maxFrequentRows: 2,
        perLine: 8,
        autoFocus: true,
        onEmojiSelect: (emoji: { native: string }) => {
          pick(emoji.native);
          setAt(undefined);
        },
      });
      element.replaceChildren(picker as unknown as Node);
    });
    const away = (event: MouseEvent) => {
      if (element.contains(event.target as Node) || button.current?.contains(event.target as Node)) return;
      setAt(undefined);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      event.stopPropagation();
      setAt(undefined);
      button.current?.focus();
    };
    document.addEventListener("mousedown", away);
    window.addEventListener("keydown", escape, true);
    return () => {
      alive = false;
      document.removeEventListener("mousedown", away);
      window.removeEventListener("keydown", escape, true);
    };
  }, [at, pick]);

  return (
    <>
      <button
        ref={button}
        type="button"
        className={`icon-well ${at ? "on" : ""}`}
        title="Choose an icon"
        aria-label="Choose an icon"
        aria-expanded={Boolean(at)}
        onClick={() => {
          if (at) return setAt(undefined);
          const box = button.current?.getBoundingClientRect();
          if (box) setAt({ top: Math.min(box.bottom + 6, window.innerHeight - 440), left: Math.max(8, Math.min(box.left, window.innerWidth - 360)) });
        }}
      >
        {value ? (
          <span className="ws-glyph" style={{ width: size, height: size, fontSize: size - 2 }}>
            {value}
          </span>
        ) : (
          fallback
        )}
      </button>
      {at ? (
        <div className="emoji-popover" style={{ top: at.top, left: at.left }}>
          <div ref={host} className="emoji-host" />
          {value ? (
            <button
              type="button"
              className="emoji-clear"
              onClick={() => {
                pick("");
                setAt(undefined);
              }}
            >
              No icon, use the folder
            </button>
          ) : null}
        </div>
      ) : null}
    </>
  );
}

export function RevealButton({ path, act, label, title: hint }: { path: string; act: (action: { kind: "reveal"; path: string }) => void; label?: string; title?: string }) {
  const title = hint ?? label ?? "Open the folder";
  return (
    <button
      type="button"
      className={label ? "link-button reveal" : "ghost small"}
      title={title}
      aria-label={title}
      onClick={(event) => {
        event.stopPropagation();
        act({ kind: "reveal", path });
      }}
    >
      <Icon name="workspace" size={14} />
      {label ?? null}
    </button>
  );
}

export interface Choice {
  value: number;
  label: string;
  hint?: string;
}

export function matchChoices(choices: Choice[], query: string): Choice[] {
  const words = query.toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return choices;
  return choices.filter((choice) => words.every((word) => `${choice.label} ${choice.hint ?? ""}`.toLowerCase().includes(word)));
}

export function MultiSelect({ choices, selected, change, placeholder, label }: { choices: Choice[]; selected: number[]; change: (next: number[]) => void; placeholder: string; label: string }) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [hot, setHot] = useState(0);
  const box = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLInputElement>(null);
  const shown = matchChoices(choices, query);
  const picked = selected.flatMap((value) => choices.filter((choice) => choice.value === value));
  const flip = (value: number) => {
    change(selected.includes(value) ? selected.filter((known) => known !== value) : [...selected, value]);
    setQuery("");
  };

  useEffect(() => {
    if (!open) return;
    const away = (event: MouseEvent) => {
      if (!box.current?.contains(event.target as Node)) setOpen(false);
    };
    document.addEventListener("mousedown", away);
    return () => document.removeEventListener("mousedown", away);
  }, [open]);

  useEffect(() => setHot(0), [query]);

  return (
    <div className="combo" ref={box}>
      <div className={`combo-field ${open ? "on" : ""}`} onClick={() => input.current?.focus()}>
        {picked.map((choice) => (
          <span key={choice.value} className="combo-tag">
            <span className="combo-tag-text">{choice.label}</span>
            <button
              type="button"
              className="combo-tag-remove"
              aria-label={`Remove ${choice.label}`}
              onClick={(event) => {
                event.stopPropagation();
                flip(choice.value);
              }}
            >
              <Icon name="close" size={12} />
            </button>
          </span>
        ))}
        <input
          ref={input}
          autoComplete="off"
          data-1p-ignore
          aria-label={label}
          role="combobox"
          aria-expanded={open}
          value={query}
          placeholder={picked.length === 0 ? placeholder : "Add"}
          onFocus={() => setOpen(true)}
          onChange={(event) => {
            setQuery(event.target.value);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown") {
              event.preventDefault();
              setOpen(true);
              setHot((at) => Math.min(shown.length - 1, at + 1));
            } else if (event.key === "ArrowUp") {
              event.preventDefault();
              setHot((at) => Math.max(0, at - 1));
            } else if (event.key === "Enter") {
              event.preventDefault();
              const choice = shown[hot];
              if (open && choice) flip(choice.value);
            } else if (event.key === "Backspace" && !query && selected.length > 0) {
              change(selected.slice(0, -1));
            } else if (event.key === "Escape" && open) {
              event.preventDefault();
              event.stopPropagation();
              setOpen(false);
            }
          }}
        />
        <Icon name="open" size={14} className="combo-chevron" />
      </div>
      {open ? (
        <div className="combo-pop" role="listbox" aria-multiselectable="true" aria-label={label}>
          {shown.length === 0 ? <div className="combo-empty">No steps match.</div> : null}
          {shown.map((choice, at) => {
            const on = selected.includes(choice.value);
            return (
              <button
                key={choice.value}
                type="button"
                role="option"
                aria-selected={on}
                className={`combo-item ${at === hot ? "hot" : ""}`}
                onMouseEnter={() => setHot(at)}
                onMouseDown={(event) => event.preventDefault()}
                onClick={() => flip(choice.value)}
              >
                <span className={`combo-check ${on ? "on" : ""}`}>{on ? <Icon name="done" size={12} /> : null}</span>
                <span className="combo-item-text">
                  {choice.label}
                  {choice.hint ? <span className="combo-hint">{choice.hint}</span> : null}
                </span>
              </button>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
