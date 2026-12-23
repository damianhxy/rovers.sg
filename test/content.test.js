// Admin content management: events and photos, resources, the link shortener.
const { test, describe, before, after } = require("node:test");
const assert = require("node:assert/strict");
const fs = require("node:fs");
const path = require("node:path");
const { start, Client, ADMIN } = require("./helpers/app.js");
const dayjs = require("dayjs");
dayjs.extend(require("dayjs/plugin/utc"));
dayjs.extend(require("dayjs/plugin/timezone"));

// Smallest valid PNG (1x1 transparent pixel).
const PNG = Buffer.from(
  "89504e470d0a1a0a0000000d49484452000000010000000108060000001f15c489" +
    "0000000d4944415478da63f8ffff3f0005fe02fea7d6a4500000000049454e44ae426082",
  "hex",
);

let app;
let admin;
before(async function () {
  app = await start();
  admin = new Client(app.baseUrl);
  await admin.signIn(ADMIN.username, ADMIN.password);
  await admin.get("/users/profile");
  // Files outside the uploads tree that admin requests must never be able to delete.
  fs.writeFileSync(path.join(app.dir, "canary.txt"), "canary");
  fs.mkdirSync(path.join(app.dir, "canary-dir"));
});
after(() => app.stop());

function canariesIntact() {
  assert.ok(fs.existsSync(path.join(app.dir, "canary.txt")), "canary.txt was deleted");
  assert.ok(fs.existsSync(path.join(app.dir, "canary-dir")), "canary-dir was deleted");
}

async function createEvent(fields = {}) {
  await admin.get("/events/add");
  const res = await admin.post("/events", {
    title: "Hike",
    start: "2026-11-10T10:00",
    end: "2026-11-10T12:30",
    location: "MacRitchie",
    link: "https://example.org/hike",
    category: "Adventure",
    ...fields,
  });
  assert.equal(res.status, 302);
  assert.match(res.location, /^\/events\/[A-Za-z0-9]+$/, "event not created: " + res.location);
  assert.notEqual(res.location, "/events/add");
  return res.location.split("/")[2];
}

async function eventPage(id) {
  const res = await admin.get("/events/" + id);
  assert.equal(res.status, 200);
  return res.text;
}

describe("events", function () {
  test("times are stored in Singapore time whatever the host zone", async function () {
    const id = await createEvent();
    assert.match(await eventPage(id), /data-name="start" data-value="[^"]+">10 Nov 26 \| 10:00</);
    const feed = JSON.parse((await admin.get("/events/feed?start=2026-11-01&end=2026-12-01")).text);
    const event = feed.find((e) => e._id === id);
    assert.equal(event.start, "2026-11-10T10:00:00+08:00");
    assert.equal(event.end, "2026-11-10T12:30:00+08:00");
    assert.equal(event.duration, "2 hours 30 minutes");
  });

  test("the event page fills the time inputs in Singapore time", async function () {
    const id = await createEvent();
    assert.match(await eventPage(id), /data-name="start" data-value="2026-11-10T10:00"/);
  });

  test("inline edits: start time, title", async function () {
    const id = await createEvent();
    let res = await admin.ajax("PUT", "/events", {
      pk: id,
      name: "start",
      value: "2026-11-10T09:00",
    });
    assert.equal(res.status, 200, res.text);
    assert.deepEqual(JSON.parse(res.text), {
      field: "start",
      value: "2026-11-10T09:00",
      text: "10 Nov 26 | 09:00",
      duration: "3 hours 30 minutes",
    });
    res = await admin.ajax("PUT", "/events", { pk: id, name: "end", value: "2026-11-10T13:00:00" });
    assert.equal(JSON.parse(res.text).duration, "4 hours", "seconds in the value are accepted");
    for (const value of ["10 Nov 26 10:00", "2026-11-10", "2026-13-10T10:00"]) {
      res = await admin.ajax("PUT", "/events", { pk: id, name: "start", value });
      assert.equal(res.status, 400, value);
    }
    res = await admin.ajax("PUT", "/events", { pk: id, name: "title", value: "Hike 2" });
    assert.equal(res.status, 200);
    assert.match(await eventPage(id), /Hike 2/);
  });

  test("an event stays upcoming until it ends, and no longer", async function () {
    // Times in the add-event form's format, in Singapore time, relative to now.
    const sg = (minutes) =>
      dayjs().tz("Asia/Singapore").add(minutes, "minute").format("YYYY-MM-DDTHH:mm");
    await createEvent({ title: "Ends soon", start: sg(-120), end: sg(60), category: "courses" });
    await createEvent({ title: "Just ended", start: sg(-180), end: sg(-60), category: "courses" });
    for (const url of ["/", "/events", "/events/category/courses"]) {
      const page = (await admin.get(url)).text;
      assert.match(page, /Ends soon/, url);
      assert.doesNotMatch(page, /Just ended/, url);
    }
  });

  test("calendar feed includes an early-morning event on the first day of the range", async function () {
    const id = await createEvent({ start: "2026-12-01T02:00", end: "2026-12-01T03:00" });
    const feed = JSON.parse((await admin.get("/events/feed?start=2026-12-01&end=2027-01-01")).text);
    assert.ok(
      feed.some((e) => e._id === id),
      "event at 02:00 on 1 Dec missing from December",
    );
    const nov = JSON.parse((await admin.get("/events/feed?start=2026-11-01&end=2026-12-01")).text);
    assert.ok(!nov.some((e) => e._id === id), "event at 02:00 on 1 Dec shown in November");
  });

  test("start after end is rejected", async function () {
    await admin.get("/events/add");
    const res = await admin.post("/events", {
      title: "Backwards",
      start: "2026-11-10T12:00",
      end: "2026-11-10T10:00",
    });
    assert.equal(res.location, "/events/add");
  });

  test("internal fields cannot be edited", async function () {
    const id = await createEvent();
    for (const name of ["photos", "favourite", "url", "_id"]) {
      const res = await admin.ajax("PUT", "/events", { pk: id, name, value: "x" });
      assert.equal(res.status, 400, name);
    }
  });

  test("non-HTTP links are rejected", async function () {
    const id = await createEvent();
    for (const value of ["javascript://x%0aalert(1)", "data:text/html,<b>x</b>"]) {
      const res = await admin.ajax("PUT", "/events", { pk: id, name: "link", value });
      assert.equal(res.status, 400, value);
    }
  });

  test("delete ignores ids that point outside the uploads folder", async function () {
    for (const id of ["../../canary-dir", "../../canary.txt", ""]) {
      const res = await admin.ajax("DELETE", "/events", { id });
      assert.equal(res.status, 400, id);
    }
    canariesIntact();
  });

  test("delete removes the event and its upload folder", async function () {
    const id = await createEvent();
    assert.ok(fs.existsSync(path.join(app.dir, "public", "uploads", id)));
    const res = await admin.ajax("DELETE", "/events", { id });
    assert.equal(res.status, 200);
    assert.equal(fs.existsSync(path.join(app.dir, "public", "uploads", id)), false);
    assert.equal((await admin.get("/events/" + id)).status, 302);
  });
});

describe("photos", function () {
  test("upload, serve sandboxed, mark favourite, delete", async function () {
    const id = await createEvent();
    await eventPage(id);
    let res = await admin.upload("/events/" + id, {}, [
      { name: "pic.png", type: "image/png", content: PNG },
    ]);
    assert.equal(res.status, 302);
    assert.equal(res.location, "/events/" + id);

    const page = await eventPage(id);
    const photo = page.match(/\/uploads\/[A-Za-z0-9]+\/[0-9a-f-]+\.png/);
    assert.ok(photo, "photo not listed on the event page");
    res = await admin.get(photo[0]);
    assert.equal(res.status, 200);
    assert.equal(res.headers.get("content-security-policy"), "sandbox; default-src 'none'");

    res = await admin.ajax("PUT", "/events/" + id, { name: "pic.png" });
    assert.equal(res.status, 302);
    res = await admin.ajax("DELETE", "/events/" + id, { name: "pic.png" });
    assert.equal(res.status, 200);
    assert.equal(fs.readdirSync(path.join(app.dir, "public", "uploads", id)).length, 0);
  });

  test("upload with a bad CSRF token is rejected and writes nothing", async function () {
    const id = await createEvent();
    const data = new FormData();
    data.append("_csrf", "wrong");
    data.append("file", new Blob([PNG], { type: "image/png" }), "pic.png");
    const res = await admin.request("POST", "/events/" + id, { body: data });
    assert.equal(res.status, 403);
    assert.equal(fs.readdirSync(path.join(app.dir, "public", "uploads", id)).length, 0);
  });

  test("SVG and other non-photo types are rejected", async function () {
    const id = await createEvent();
    await eventPage(id);
    const svg = '<svg xmlns="http://www.w3.org/2000/svg"><script>alert(1)</script></svg>';
    await admin.upload("/events/" + id, {}, [
      { name: "x.svg", type: "image/svg+xml", content: svg },
    ]);
    assert.equal(fs.readdirSync(path.join(app.dir, "public", "uploads", id)).length, 0);
  });
});

describe("resources", function () {
  async function listed() {
    const res = await admin.get("/resources");
    return [
      ...res.text.matchAll(
        /data-id="([A-Za-z0-9]+)" data-edit-url[^]*?data-name="name" href="([^"]+)"/g,
      ),
    ].map((m) => ({ id: m[1], href: m[2] }));
  }

  test("file upload is stored outside public/ and downloaded as an attachment", async function () {
    await admin.get("/resources");
    const res = await admin.upload("/resources", { name: "Form A", category: "Forms" }, [
      { name: "form-a.pdf", type: "application/pdf", content: "%PDF-1.4 test" },
    ]);
    assert.equal(res.status, 302);
    assert.equal(res.location, "/resources#upload");
    const item = (await listed()).find((r) => r.href.endsWith("/download"));
    assert.ok(item, "uploaded resource not listed");
    const download = await admin.get(item.href);
    assert.equal(download.status, 200);
    assert.equal(download.headers.get("content-disposition"), 'attachment; filename="form-a.pdf"');
    assert.equal(download.text, "%PDF-1.4 test");

    assert.equal((await admin.ajax("DELETE", "/resources", { id: item.id })).status, 200);
    assert.equal((await admin.get(item.href)).status, 404);
  });

  test("link resources work; editing the stored path is refused", async function () {
    await admin.get("/resources");
    await admin.post("/resources", {
      name: "Link",
      category: "Forms",
      url: "https://example.com/x",
    });
    const item = (await listed()).find((r) => r.href === "https://example.com/x");
    assert.ok(item, "link resource not listed");
    const res = await admin.ajax("PUT", "/resources", {
      pk: item.id,
      name: "path",
      value: "canary.txt",
    });
    assert.equal(res.status, 400);
    assert.equal((await admin.ajax("DELETE", "/resources", { id: item.id })).status, 200);
    canariesIntact();
  });
});

describe("link shortener", function () {
  test("create and follow a short link", async function () {
    await admin.get("/users/profile");
    await admin.post("/s", { name: "Example", orgurl: "example.com/page", newurl: "ex" });
    const res = await admin.get("/s/ex");
    assert.equal(res.status, 302);
    assert.equal(res.location, "http://example.com/page");
  });

  test("non-HTTP targets are refused", async function () {
    await admin.get("/users/profile");
    await admin.post("/s", { name: "Bad", orgurl: "javascript://x%0aalert(1)", newurl: "bad" });
    const res = await admin.get("/s/bad");
    assert.doesNotMatch(res.location || "", /^javascript:/i);
    assert.doesNotMatch(res.text, /javascript:/i);
  });
});

describe("pages whose record is gone", function () {
  // Follows redirects like a browser, which keeps sending the page the user started from.
  async function landsOn(url, referer) {
    const visitor = new Client(app.baseUrl);
    for (let hops = 0; hops < 5; hops++) {
      const headers = { referer: app.baseUrl + referer };
      const res = await visitor.request("GET", url, { headers });
      if (res.status !== 302) {
        assert.match(res.text, /Event does not exist|Invalid link/, "no message on " + url);
        return url;
      }
      url = res.location.replace(app.baseUrl, "");
    }
    assert.fail("redirect loop at " + url);
  }

  test("a missing page returns to the page the user came from", async function () {
    assert.equal(await landsOn("/events/gone", "/events/all"), "/events/all");
    assert.equal(await landsOn("/s/gone", "/resources?x=1"), "/resources?x=1");
  });

  test("a missing page is never sent back to itself", async function () {
    for (const [page, expected] of [
      ["/events/gone", "/events"],
      ["/events/gone?x=100%", "/events"], // the redirect changes how this is escaped
      ["/s/gone", "/"],
    ]) {
      assert.equal(await landsOn(page, page), expected, page);
    }
  });

  test("two pages never send the user back and forth", async function () {
    assert.equal(await landsOn("/events/gone", "/s/gone"), "/events");
    assert.equal(await landsOn("/s/gone", "/events/gone"), "/events");
    // A short link that leads to a missing page on this site.
    await admin.get("/users/profile");
    await admin.post("/s", { name: "Old", orgurl: app.baseUrl + "/events/gone", newurl: "old" });
    assert.equal(await landsOn("/s/old", "/s/old"), "/events");
  });
});
