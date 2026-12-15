'use strict';

// Roteador por acao para as funcoes com rota dinamica da Vercel.
// A acao pode vir do caminho original (/api/auth/login) ou do parametro
// da rota dinamica ([action]). Todas as acoes do grupo rodam em uma unica
// funcao serverless, para respeitar o limite do plano gratuito da Vercel.

const { json } = require('./http');

function actionOf(req, actions) {
  let pathname = '/';
  try {
    pathname = new URL(req.url || '/', 'http://local').pathname;
  } catch (err) {
    pathname = String(req.url || '/').split('?')[0];
  }

  const parts = pathname.split('/').filter(Boolean);
  for (let i = parts.length - 1; i >= 0; i -= 1) {
    if (actions.includes(parts[i])) return parts[i];
  }

  const query = req.query && typeof req.query === 'object' ? req.query : {};
  for (const value of [query.action, query.slug, query.id]) {
    if (typeof value === 'string' && actions.includes(value)) return value;
  }
  return '';
}

function actionRouter(routes) {
  const actions = Object.keys(routes);

  return async function handler(req, res) {
    const action = actionOf(req, actions);
    if (!action) return json(res, 404, { error: 'Rota nao encontrada.' });
    return routes[action](req, res);
  };
}

module.exports = { actionRouter };
