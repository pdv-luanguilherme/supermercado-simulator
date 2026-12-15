'use strict';

// Conexao com o banco. Roda SOMENTE no servidor (api/ e lib/).
// Usa a chave secreta, que ignora o RLS. Nada disso vai para o navegador.
// E o mesmo projeto Supabase do Supermercado Simulator.

const { createClient } = require('@supabase/supabase-js');

let client = null;

function db() {
  if (client) return client;

  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SECRET_KEY || process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();

  if (!url || !key) {
    throw new Error('Configure SUPABASE_URL e SUPABASE_SECRET_KEY no servidor.');
  }

  if (key.startsWith('sb_publishable_')) {
    throw new Error('A chave publicavel nao pode ser usada no servidor. Use a chave secreta (sb_secret_...).');
  }

  client = createClient(url, key, {
    auth: { persistSession: false, autoRefreshToken: false }
  });

  return client;
}

module.exports = { db };
