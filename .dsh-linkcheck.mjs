import fs from 'node:fs';
import path from 'node:path';

const PUB = 'public';
const BASE = '/blog/';
const files = [];
(function walk(d){ for (const e of fs.readdirSync(d,{withFileTypes:true})) { const p = path.join(d,e.name); e.isDirectory()? walk(p) : files.push(p); } })(PUB);

const exists = (u) => {
  let rel = u.split('#')[0].split('?')[0];
  if (!rel.startsWith(BASE)) return null;              // 不是本站内部链接
  rel = decodeURIComponent(rel.slice(BASE.length));
  if (rel === '' || rel.endsWith('/')) rel += 'index.html';
  const f = path.join(PUB, rel);
  if (fs.existsSync(f) && fs.statSync(f).isFile()) return true;
  return false;
};

let checked = 0, bad = [];
for (const f of files.filter(x => x.endsWith('.html'))) {
  const html = fs.readFileSync(f, 'utf8');
  for (const m of html.matchAll(/href=(?:"([^"]*)"|([^\s>]+))/g)) {
    const u = m[1] ?? m[2];
    if (!u || u.startsWith('http') || u.startsWith('#') || u.startsWith('mailto:')) continue;
    const ok = exists(u);
    if (ok === null) { if (u.startsWith('/') && !u.startsWith(BASE)) { bad.push([f, u, 'MISSING BASE /blog']); checked++; } continue; }
    checked++;
    if (!ok) bad.push([f, u, 'file not found']);
  }
}
const seen = new Set();
for (const [f,u,r] of bad) { const k=u+r; if(seen.has(k)) continue; seen.add(k); console.log(r.padEnd(18), u, ' <- ', f.replace(/\\/g,'/')); }
console.log('---');
console.log('checked', checked, 'internal links, broken', seen.size);
