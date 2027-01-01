// An HTML file as a page for the clients' previews (`<file>/html` in src/remote.ts; WebView.qml, WebPage.kt). Whoever
// wrote it is not trusted: it is drawn with what it carries itself and nothing else. The policy refuses scripts, forms,
// frames and every address but data:, and its sandbox refuses a refresh and sound that starts by itself. What a policy
// does not cover is a <link> that only opens a connection (preconnect, dns-prefetch), so no link is left one.
import { isUtf8 } from "node:buffer";

/** Android's WebPage.kt sends the same with the bytes it is given; test/page.test.ts holds the two together. */
export const PAGE_POLICY =
	"sandbox; default-src 'none'; style-src 'unsafe-inline'; img-src data:; media-src data:; font-src data:; form-action 'none'; base-uri 'none'";

export const PAGE_HEADERS: Readonly<Record<string, string>> = {
	"content-type": "text/html; charset=utf-8",
	"content-security-policy": PAGE_POLICY,
	"x-dns-prefetch-control": "off",
	"x-content-type-options": "nosniff",
	"referrer-policy": "no-referrer",
	"cache-control": "no-store",
};

/** BYTES as that page, in UTF-8 whatever it was written in, so no other encoding can hide a tag from the line below. */
export function pageOf(bytes: Buffer): Buffer {
	const text = isUtf8(bytes) ? bytes.toString("utf8") : new TextDecoder("windows-1252").decode(bytes);
	return Buffer.from(text.replace(/<link/gi, "<x-link"));
}

/** Whether a file by NAME is an HTML page. */
export const isPage = (name: string) => /\.html?$/i.test(name);
