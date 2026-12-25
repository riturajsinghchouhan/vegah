const ZOHO_PAY_SRC = "https://static.zohocdn.com/zpay/zpay-js/v1/zpayments.js";

// One shared promise for the whole app, as with the Razorpay SDK.
let zohoScriptPromise = null;
export const loadZohoPayScript = () => {
  if (window.ZPayments) return Promise.resolve(true);
  if (zohoScriptPromise) return zohoScriptPromise;

  zohoScriptPromise = new Promise((resolve) => {
    const existing = document.querySelector(`script[src="${ZOHO_PAY_SRC}"]`);
    const script = existing || document.createElement("script");
    script.addEventListener("load", () => resolve(true));
    script.addEventListener("error", () => {
      zohoScriptPromise = null; // let a retry re-attempt the download
      resolve(false);
    });
    if (!existing) {
      script.src = ZOHO_PAY_SRC;
      script.async = true;
      document.body.appendChild(script);
    }
  });
  return zohoScriptPromise;
};

/**
 * Opens Zoho's checkout for a payment session the server opened (the `zoho`
 * block of an order response). Resolves with Zoho's payment id once the rider
 * has paid, or null if they closed the window. The server still has to verify
 * that id before anything counts as paid.
 */
export const openZohoCheckout = async (zoho, { amount, description }) => {
  const loaded = await loadZohoPayScript();
  if (!loaded || !window.ZPayments) {
    throw new Error("Could not load the payment window. Please check your connection and try again.");
  }
  if (!zoho?.accountId || !zoho?.apiKey || !zoho?.sessionId) {
    throw new Error("Payment gateway is not configured correctly. Please contact support.");
  }

  const instance = new window.ZPayments({
    account_id: zoho.accountId,
    domain: zoho.domain || "IN",
    otherOptions: { api_key: zoho.apiKey },
  });

  try {
    const data = await instance.requestPaymentMethod({
      amount: Number(amount).toFixed(2),
      currency_code: "INR",
      currency_symbol: "₹",
      payments_session_id: zoho.sessionId,
      business: "Swoop EVs",
      description,
    });
    return data?.payment_id || null;
  } catch (err) {
    if (err?.code === "widget_closed") return null;
    throw new Error(err?.message || "Payment failed! Please try again.");
  } finally {
    try {
      await instance.close();
    } catch {
      // Already closed.
    }
  }
};
