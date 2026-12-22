/**
 * A link from user-editable or imported data, made safe for href: only http(s) is kept as is; anything else
 * (javascript:, data:, vbscript:) is treated as a host name and gets https:// in front, so it can never run script.
 */
export const safeUrl = (u: string) => {
  const t = u.trim()
  return /^https?:\/\//i.test(t) ? t : t ? `https://${t}` : ''
}
