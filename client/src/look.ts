import { monogram } from "./format";
import type { Account, AccountColor, AccountStyle } from "./types";

/** Account colours: a fixed palette, stored by name (the server accepts only these names). */
export const ACCOUNT_COLORS = ["blue", "amber", "violet", "green", "teal", "rose", "slate", "olive"] as const;
export const COLOR_HEX: Record<AccountColor, string> = {
  blue: "#3f6496", amber: "#87561c", violet: "#634a92", green: "#386a4d",
  teal: "#2c6b6b", rose: "#8e4560", slate: "#4a5563", olive: "#5f6420",
};
export const COLOR_NAME: Record<AccountColor, string> = {
  blue: "Blue", amber: "Amber", violet: "Violet", green: "Green", teal: "Teal", rose: "Rose", slate: "Slate", olive: "Olive",
};

export type Look = { color: AccountColor; hex: string; mono: string };

/** Each account's colour and monogram: the user's choice, else a colour by position and initials of the name. */
export function accountLooks(accounts: Account[], styles: Record<string, AccountStyle>): Map<string, Look> {
  const map = new Map<string, Look>();
  accounts.forEach((a, i) => {
    const st = styles[a.id] ?? {};
    const color = st.color ?? ACCOUNT_COLORS[i % 6]!;
    map.set(a.id, { color, hex: COLOR_HEX[color], mono: st.mono || monogram(a.name) });
  });
  return map;
}

/** A monogram as typed: letters and digits only, at most two, upper case. */
export function cleanMono(s: string): string {
  return Array.from(s.normalize("NFC")).filter((c) => /[\p{L}\p{N}]/u.test(c)).slice(0, 2).join("").toUpperCase();
}
