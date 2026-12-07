#!/usr/bin/env node
/**
 * Tell Bing, Yandex and other IndexNow search engines about the site's pages (ChatGPT search and Copilot read Bing's index).
 * Run it after a deploy, from any computer with Node 18+:
 *
 *   node scripts/indexnow.mjs                 # every address in the live sitemap
 *   node scripts/indexnow.mjs https://drmstays.vn/en/monthly-rent https://drmstays.vn/en/journal/some-post
 *
 * The key file public/72032b35ad5fe4d7038642d2f78d917c.txt must be live at https://drmstays.vn/72032b35ad5fe4d7038642d2f78d917c.txt first (the script checks).
 * The key is not a secret: IndexNow requires it to be public.
 */
const HOST = "drmstays.vn";
const KEY = "72032b35ad5fe4d7038642d2f78d917c";
const ORIGIN = `https://${HOST}`;
const KEY_URL = `${ORIGIN}/${KEY}.txt`;

async function sitemapUrls() {
  const response = await fetch(`${ORIGIN}/sitemap.xml`);
  if (!response.ok) throw new Error(`sitemap answered ${response.status}`);
  const xml = await response.text();
  // Only <loc> entries of pages (alternate hreflang links repeat them, so de-duplicate).
  return [...new Set([...xml.matchAll(/<loc>([^<]+)<\/loc>/g)].map(match => match[1].trim()))];
}

const keyCheck = await fetch(KEY_URL);
if (!keyCheck.ok || (await keyCheck.text()).trim() !== KEY) {
  console.error(`Key file not live yet at ${KEY_URL} (status ${keyCheck.status}). Deploy first, then run this again.`);
  process.exit(1);
}

const given = process.argv.slice(2);
const urlList = (given.length ? given : await sitemapUrls()).filter(url => url.startsWith(ORIGIN));
if (!urlList.length) { console.error("No addresses to send."); process.exit(1); }

const response = await fetch("https://api.indexnow.org/indexnow", {
  method: "POST",
  headers: { "Content-Type": "application/json; charset=utf-8" },
  body: JSON.stringify({ host: HOST, key: KEY, keyLocation: KEY_URL, urlList }),
});
// 200 = accepted, 202 = accepted (key being validated). 4xx = see the message below.
console.log(`IndexNow answered ${response.status} for ${urlList.length} addresses.`);
if (response.status >= 400) { console.error(await response.text()); process.exit(1); }
