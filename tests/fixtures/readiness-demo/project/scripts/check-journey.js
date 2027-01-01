"use strict";
// Jornada crítica: montar o carrinho, usar cupom, pagar e consultar o próprio pedido.
const assert = require("node:assert/strict");
const { total } = require("../src/cart");
const { findOrder } = require("../src/orders");
assert.equal(total([{ price: 5000, quantity: 1 }], 1000), 6000);
assert.equal(total([{ price: 30000, quantity: 1 }], 1000), 29000);
assert.equal(findOrder("p2", "bruno").id, "p2");
