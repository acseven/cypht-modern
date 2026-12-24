/** Shared 16×16 stroke icons: one component, named paths. */
export const Icon = ({ d }: { d: string }) => (
  <svg viewBox="0 0 16 16" width="15" height="15" aria-hidden="true"><path d={d} fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" /></svg>
);

export const ICONS = {
  archive: "M2.5 6v7.5h11V6M2 3.5h12V6H2zM6.5 9h3",
  trash: "M3 4.5h10M6 4.5V3h4v1.5M4.5 4.5l.6 9.5h5.8l.6-9.5M6.7 7.5v4M9.3 7.5v4",
  move: "M2 4.5h4l1.5 2H14v7H2zM7.5 11.5V8.8M6.2 10.2l1.3-1.4 1.3 1.4",
  markRead: "M2 7.5L8 4l6 3.5V13H2zM2 7.5l6 3 6-3",
  markUnread: "M2 4.5h12v8H2zM2 5.5l6 4 6-4",
  flag: "M4 14V2.5M4 3h7.5L10 5.5l1.5 2.5H4",
  reply: "M6.5 3.5L2.5 7.5l4 4M2.5 7.5H9a4.5 4.5 0 0 1 4.5 4.5v.5",
  replyAll: "M8.5 3.5l-4 4 4 4M4.5 7.5H10a4 4 0 0 1 4 4v1M5 3.5l-4 4 4 4",
  forward: "M9.5 3.5l4 4-4 4M13.5 7.5H7A4.5 4.5 0 0 0 2.5 12v.5",
  edit: "M3 13l.6-2.8L10.8 3 13 5.2l-7.2 7.2L3 13z",
  more: "M3 8h.8M7.6 8h.8M12.2 8h.8",
  filter: "M2.5 4h11M4.5 8h7M6.5 12h3",
  clip: "M12.5 7.5l-4.8 4.8a2.8 2.8 0 0 1-4-4L8.9 3.1a1.9 1.9 0 0 1 2.7 2.7l-5.1 5.1a.9.9 0 0 1-1.3-1.3l4.6-4.6",
} as const;
