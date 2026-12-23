// Where to send the user "back" to: the page they came from, but only if it is on this site.
// Returns a path (never a full URL), so the redirect cannot leave the site. A path starting
// with "//" (e.g. from the page /\evil.example) would be read by the browser as another host.
//
// Browsers keep the original Referer while they follow redirects, so "back" must not lead to a
// page that redirects here again. That is the page being requested (its record is gone), and,
// after a GET, any short link: it may itself redirect to, or embed, the page being requested.
module.exports = function back(req, fallback) {
  const referer = req.get("Referer");
  if (referer) {
    try {
      const url = new URL(referer);
      // Decoded, and without the query, because redirects can change how a URL is escaped.
      const from = decodeURIComponent(url.pathname);
      const here = decodeURIComponent(req.baseUrl + req.path);
      const loops = from === here || (req.method !== "POST" && /^\/s\//i.test(from));
      if (
        url.origin === req.protocol + "://" + req.get("host") &&
        !url.pathname.startsWith("//") &&
        !loops
      )
        return url.pathname + url.search;
    } catch {
      // Malformed header: use the fallback.
    }
  }
  return fallback;
};
