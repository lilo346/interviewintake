// interview.otakuasylummagazine.com has moved: Otaku Asylum Magazine is now Notice Me Magazine.
// Every request is sent to the same address on the Notice Me interview site, so links in
// old emails (/i/<code>) open the same interview there.
const http = require('http');
const TARGET = (process.env.REDIRECT_TO || 'https://interview.noticememagazine.com').replace(/\/+$/, '');

http
  .createServer((req, res) => {
    const url = req.url && req.url.startsWith('/') ? req.url : '/';
    res.writeHead(301, { Location: TARGET + url, 'Cache-Control': 'public, max-age=86400' });
    res.end(`Moved to ${TARGET + url}\n`);
  })
  .listen(process.env.PORT || 3000);
