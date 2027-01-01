"use strict";
const orders = new Map([["p1", { id: "p1", customer: "ana", total: 5000 }], ["p2", { id: "p2", customer: "bruno", total: 9000 }]]);

function findOrder(id, customer) {
  return orders.get(id) || null;
}

module.exports = { findOrder };
