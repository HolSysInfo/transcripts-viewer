const test = require("node:test")
const assert = require("node:assert/strict")
const { createHash } = require("node:crypto")
const { loadTypeScript } = require("./load-typescript.cjs")

test("Postgres HTML, assets, integrity and Mongo fallback", async t => {
  const previous = { ...process.env }
  t.after(() => { process.env = previous })
  process.env.TRANSCRIPT_DATABASE_URL = "postgres://mock"
  process.env.MONGODB_URI = "mock"
  const content = Buffer.from("<html>saved</html>")
  const sha256 = createHash("sha256").update(content).digest("hex")
  const metadata = { _id:"123", storage:"postgresql", schema_version:3, sha256 }
  const asset = { content, sha256, filename:"example.html", content_type:"text/html" }
  let legacy = 0
  let outage = false
  class Pool {
    on() {}
    async query(sql, [id]) {
      if (outage) throw new Error("timeout")
      assert.ok(sql.includes("$1"))
      if (id === "old") return { rows:[] }
      return { rows:[sql.includes("ticket_assets") ? asset : { metadata, html:content }] }
    }
  }
  const lib = loadTypeScript("src/lib/transcripts.ts", {
    pg: { Pool },
    "@/lib/mongodb": { dbConnect: async () => {
      legacy++
      return { connection:{ db:{ collection: () => ({ findOne: async ({_id}) => _id === "old" ? { _id:"old" } : null }) } } }
    } },
  })
  assert.equal((await lib.getTranscript("123")).storage, "postgresql")
  const html = await lib.getHtmlResponse("123", true)
  assert.match(html.headers.get("Content-Disposition"), /attachment/)
  assert.equal(await html.text(), content.toString())
  const id = "a".repeat(32)
  const file = await lib.getAssetResponse(id)
  assert.equal(file.headers.get("Content-Type"), "application/octet-stream")
  assert.equal(await file.text(), content.toString())
  asset.sha256 = "bad"
  assert.equal((await lib.getAssetResponse(id)).status,503)
  assert.equal(legacy,0)
  assert.equal((await lib.getTranscript("old"))._id,"old")
  assert.equal(legacy,1)
  outage = true
  assert.equal((await lib.getTranscript("old"))._id,"old")
  assert.equal((await lib.getHtmlResponse("unknown")).status,503)
})
