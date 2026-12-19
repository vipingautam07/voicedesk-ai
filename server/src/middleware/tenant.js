/** Resolves the tenant (one company / knowledge base) for a request. */
export function tenantMiddleware(req, res, next) {
  const raw = req.get('x-tenant-id') || req.body?.tenantId || 'default';
  if (!/^[a-zA-Z0-9_-]{1,64}$/.test(raw)) {
    return res.status(400).json({ error: 'Invalid tenant id. Use 1-64 letters, digits, "-" or "_".' });
  }
  req.tenantId = raw;
  next();
}
