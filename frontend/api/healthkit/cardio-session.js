import handleRequest from '../_lib/server.js';

export default async function handler(req, res) {
  const query = req.url && req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '';
  req.url = '/api/healthkit/cardio-session' + query;
  return handleRequest(req, res);
}
