const KEY = 'gallery-receipt-v1'
let latest

export function saveReceipt(order) {
  if (!order || typeof order.number !== 'string' || !Array.isArray(order.items)) throw new Error('Invalid receipt')
  latest = {
    number: order.number,
    total: order.total,
    items: order.items.map(({ id, artist, title, year, price }) => ({ id, artist, title, year, price })),
  }
  try { sessionStorage.setItem(KEY, JSON.stringify(latest)) } catch {}
}

export function getReceipt(number) {
  let receipt = latest
  if (!receipt) {
    try { receipt = JSON.parse(sessionStorage.getItem(KEY)) } catch {}
  }
  return receipt?.number === number && Array.isArray(receipt.items) ? receipt : null
}
