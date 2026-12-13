Bun.serve({
  fetch(req) {
    const url = new URL(req.url);
    return Response.json({ url: req.url, pathname: url.pathname });
  },
});
