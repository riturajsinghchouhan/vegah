import { formatCurrency } from "../../utils/formatters";

const rows = (pricing) => [
  { label: `Rental (${pricing.durationLabel})`, value: pricing.rentalBase },
  { label: "Security deposit", value: pricing.securityDeposit },
  { label: `Service fee (${pricing.serviceChargeRate ?? 5}%)`, value: pricing.serviceFee },
  ...(pricing.platformFee ? [{ label: "Platform fee", value: pricing.platformFee }] : []),
  ...(pricing.batteryPackageFee ? [{ label: "Battery package", value: pricing.batteryPackageFee }] : []),
  ...(pricing.discountAmount
    ? [{ label: "Coupon discount", value: -pricing.discountAmount, highlight: true }]
    : []),
  { label: `Taxes & GST (${pricing.gstRate ?? 18}%)`, value: pricing.taxes },
];

// `depositLater`: the rider is paying the deposit after pickup, so the total is
// split into what is paid now and what is due later.
const PriceBreakdown = ({ pricing, depositLater = false }) => (
  <section className="surface-card p-4">
    <h3 className="text-base font-semibold text-app-text">Booking summary</h3>
    <div className="mt-4 space-y-3">
      {rows(pricing).map((row) => (
        <div key={row.label} className="flex items-center justify-between text-sm text-app-subtle">
          <span>{row.label}</span>
          <span className={`font-medium ${row.highlight ? "text-green-600" : "text-app-text"}`}>
            {row.highlight ? `- ${formatCurrency(Math.abs(row.value))}` : formatCurrency(row.value)}
          </span>
        </div>
      ))}
      <div className="border-t border-dashed border-app-border pt-3">
        <div className="flex items-center justify-between">
          <span className="text-sm font-semibold text-app-text">Total payable</span>
          <span className="text-lg font-semibold text-app-primary">{formatCurrency(pricing.total)}</span>
        </div>
        {depositLater && (
          <div className="mt-2 space-y-1 text-sm">
            <div className="flex items-center justify-between">
              <span className="font-semibold text-app-text">Pay now</span>
              <span className="font-semibold text-app-text">{formatCurrency(pricing.total - pricing.securityDeposit)}</span>
            </div>
            <div className="flex items-center justify-between text-app-subtle">
              <span>Security deposit, due after pickup</span>
              <span>{formatCurrency(pricing.securityDeposit)}</span>
            </div>
          </div>
        )}
      </div>
    </div>
  </section>
);

export default PriceBreakdown;
