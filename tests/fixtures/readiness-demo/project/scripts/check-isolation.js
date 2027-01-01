"use strict";
const assert = require("node:assert/strict");
const { findOrder } = require("../src/orders");
assert.equal(findOrder("p2", "ana"), null, "ana não pode ver o pedido de bruno");
assert.equal(findOrder("p2"), null, "sem cliente identificado não há pedido");
