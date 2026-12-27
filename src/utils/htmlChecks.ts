const BOT_CHALLENGE_RE =
  /challenges\.cloudflare\.com\/turnstile|\/cdn-cgi\/challenge-platform|_cf_chl_opt|cf-turnstile|<title>\s*just a moment\.\.\.\s*<\/title>/i;
const WAF_BLOCK_RE =
  /attention required!\s*\|\s*cloudflare|sorry,\s*you have been blocked/i;

/** True when the page is a bot-verification or JavaScript challenge. */
export function isBotChallengeHtml(html: string): boolean {
  return BOT_CHALLENGE_RE.test(html) || WAF_BLOCK_RE.test(html);
}

export { BOT_CHALLENGE_RE, WAF_BLOCK_RE };
