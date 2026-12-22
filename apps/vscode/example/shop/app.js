// Arbor's example: the shop's cart. It has two bugs for Arbor to find in the browser.
const cart = { count: 0, total: 0 }

function show() {
	document.getElementById("cart").textContent = `Cart: ${cart.count} hats, ${cart.total.toFixed(2)}`
}

for (const button of document.querySelectorAll("button[data-price]")) {
	button.addEventListener("click", () => {
		cart.count++
		cart.total = cart.total + button.dataset.price
		show()
		saveCart()
	})
}

function saveCart() {
	localStorage.setItem("cart", JSON.stringify(cart))
	console.log("cart saved", cart)
	reportToShop(cart)
}

show()
