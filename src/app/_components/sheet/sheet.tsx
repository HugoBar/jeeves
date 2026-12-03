"use client";

import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { t } from "@/strings";
import { FormError } from "../form-error/form-error";

// A bottom sheet on phone and a centered dialog on desktop. Mount it to open
// it and unmount it to close it. A native modal dialog, so Escape closes it
// and the page behind can't be reached meanwhile. While `busy` it can't be
// closed, as what is running would carry on and closing would look like
// cancelling it.
export function Sheet({
  eyebrow,
  title,
  screen = title,
  className,
  busy = false,
  onClose,
  children,
}: {
  eyebrow?: ReactNode;
  title: string;
  // Which screen it shows, when screens share a title, as Add a slot's do.
  screen?: string;
  // Added to "sheet", for a sheet laid out its own way.
  className?: string;
  busy?: boolean;
  onClose: () => void;
  children?: ReactNode;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const opener = useRef<Element | null>(null);
  const heading = useRef<HTMLHeadingElement>(null);
  const titleId = useId();

  // A new screen in the sheet, as when the slot picker moves on to Change
  // Slot Category: the focus goes to its title, since what was tapped is
  // gone.
  const shownScreen = useRef(screen);
  useEffect(() => {
    if (shownScreen.current === screen) return;
    shownScreen.current = screen;
    if (!dialog.current?.contains(document.activeElement)) heading.current?.focus();
  }, [screen]);

  useEffect(() => {
    if (dialog.current && !dialog.current.open) {
      opener.current = document.activeElement;
      dialog.current.showModal();
    }
    // Back on what opened it, as the browser only does that for a dialog it
    // closes itself.
    return () => {
      if (opener.current instanceof HTMLElement) opener.current.focus();
    };
  }, []);

  return (
    <dialog
      ref={dialog}
      className={className ? `sheet ${className}` : "sheet"}
      aria-labelledby={titleId}
      onCancel={(event) => {
        if (busy) event.preventDefault();
      }}
      onClose={onClose}
    >
      <span className="sheet-handle" aria-hidden="true" />
      <div className="sheet-header">
        <div className="sheet-heading">
          {eyebrow && <span className="sheet-eyebrow">{eyebrow}</span>}
          <h2 ref={heading} id={titleId} tabIndex={-1}>
            {title}
          </h2>
        </div>
        <button type="button" className="sheet-close" aria-label={t("sheet.close")} disabled={busy} onClick={onClose}>
          <svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </button>
      </div>
      {children}
    </dialog>
  );
}

// A sheet asking before something happens. Cancel, Close and Escape do nothing
// but close it. If `onConfirm` returns a promise, the sheet waits for it with
// its buttons off; otherwise it closes straight away.
export function ConfirmSheet({
  eyebrow,
  title,
  body,
  confirmLabel,
  destructive = false,
  onConfirm,
  onClose,
  children,
}: {
  eyebrow?: string;
  title: string;
  body?: string;
  confirmLabel: string;
  destructive?: boolean;
  // A message returned says why it was refused; the sheet stays open to show it.
  onConfirm: () => void | string | null | Promise<void | string | null>;
  onClose: () => void;
  children?: ReactNode;
}) {
  const [pending, startTransition] = useTransition();
  const [refusal, setRefusal] = useState<string | null>(null);
  return (
    <Sheet eyebrow={eyebrow} title={title} busy={pending} onClose={onClose}>
      {body && <p className="sheet-body">{body}</p>}
      {children}
      {refusal && <FormError>{refusal}</FormError>}
      <div className="sheet-actions">
        <button type="button" onClick={onClose} disabled={pending}>
          {t("sheet.cancel")}
        </button>
        <button
          type="button"
          className={destructive ? "button-delete" : "button-primary"}
          disabled={pending}
          onClick={() =>
            startTransition(async () => {
              const refused = await onConfirm();
              if (typeof refused === "string") setRefusal(refused);
              else onClose();
            })
          }
        >
          {confirmLabel}
        </button>
      </div>
    </Sheet>
  );
}

// Deleting something nothing uses, which can't be undone.
export function DeleteSheet({
  name,
  onDelete,
  onClose,
}: {
  name: string;
  onDelete: () => void | Promise<void>;
  onClose: () => void;
}) {
  return (
    <ConfirmSheet
      eyebrow={t("sheet.remove")}
      title={t("sheet.deleteTitle", { name })}
      body={t("sheet.deleteBody", { name })}
      confirmLabel={t("sheet.delete")}
      destructive
      onConfirm={onDelete}
      onClose={onClose}
    >
      <ul className="sheet-effects">
        <li className="sheet-effect-gone">{t("sheet.deleteGone")}</li>
        <li className="sheet-effect-kept">{t("sheet.deleteAgain")}</li>
      </ul>
    </ConfirmSheet>
  );
}

// One line of what Archiving means, marked by how it lands.
export interface SheetEffect {
  tone: "gone" | "kept" | "warn";
  text: string;
}

// Archiving something in use, which can't be deleted. What it means differs
// from one thing to another, so `effects` lists it.
export function ArchiveSheet({
  name,
  effects,
  onArchive,
  onClose,
}: {
  name: string;
  effects: SheetEffect[];
  onArchive: () => void | Promise<void>;
  onClose: () => void;
}) {
  return (
    <ConfirmSheet
      eyebrow={t("sheet.remove")}
      title={t("sheet.archiveTitle", { name })}
      body={t("sheet.archiveBody", { name })}
      confirmLabel={t("sheet.archive")}
      destructive
      onConfirm={onArchive}
      onClose={onClose}
    >
      <ul className="sheet-effects">
        {effects.map(({ tone, text }) => (
          <li key={text} className={`sheet-effect-${tone}`}>
            {text}
          </li>
        ))}
      </ul>
    </ConfirmSheet>
  );
}
