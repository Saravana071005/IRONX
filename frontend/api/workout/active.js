import handleRequest from '../_lib/server.js';

export default async function handler(req, res) {
  req.url = '/api/workout/active' + (req.url && req.url.includes('?') ? req.url.slice(req.url.indexOf('?')) : '');
  return handleRequest(req, res);
}
