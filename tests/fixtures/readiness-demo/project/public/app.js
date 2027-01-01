"use strict";
function describeCart(items) {
  return items.map(item => item.quantity + "x " + item.name).join(", ");
}
if (typeof document !== "undefined") document.getElementById("cart").textContent = describeCart([]);
if (typeof module !== "undefined") module.exports = { describeCart };
