"use strict";
// Valores em centavos.
const SHIPPING = 2000;
const FREE_SHIPPING_FROM = 20000;

function total(items, discount = 0) {
  const subtotal = items.reduce((sum, item) => sum + item.price * item.quantity, 0);
  const shipping = subtotal >= FREE_SHIPPING_FROM ? 0 : SHIPPING;
  return subtotal - discount + shipping;
}

module.exports = { total, SHIPPING, FREE_SHIPPING_FROM };
