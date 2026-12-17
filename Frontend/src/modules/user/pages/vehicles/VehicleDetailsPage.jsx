import { Check, MapPin, Star } from "lucide-react";
import { useEffect, useState } from "react";
import { useNavigate, useParams } from "react-router-dom";
import Button from "../../../../components/common/Button";
import PageHeader from "../../../../components/layout/PageHeader";
import VehicleGallery from "../../../../components/vehicle/VehicleGallery";
import VehicleSpecs from "../../../../components/vehicle/VehicleSpecs";
import { vehicleService } from "../../../../services/vehicleService";
import { useBooking } from "../../../../hooks/useBooking";

const VehicleDetailsPage = () => {
  const { vehicleId } = useParams();
  const navigate = useNavigate();
  const { selectVehicle, booking } = useBooking();
  const [vehicle, setVehicle] = useState(null);

  useEffect(() => {
    vehicleService.getVehicleById(vehicleId).then(setVehicle);
  }, [vehicleId]);

  if (!vehicle) {
    return null;
  }


  const handleBookNow = () => {
    if (vehicle.isOutOfStock) return;
    selectVehicle(vehicle);
    navigate("/user/booking", {
      state: {
        startDate: booking.startDate,
      },
    });
  };

  return (
    <main className="page-padding">
      <PageHeader showBack subtitle="Vehicle details and booking preview" title={vehicle.name} />

      <div className="grid gap-6 xl:grid-cols-[1.2fr_0.8fr]">
        <div className="space-y-6">
          <VehicleGallery vehicle={vehicle} />

          <section className="surface-card p-5">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <p className="text-xs font-semibold uppercase tracking-[0.18em] text-app-subtle">{vehicle.type}</p>
                <h2 className="mt-2 text-3xl font-semibold tracking-tight text-app-text">{vehicle.name}</h2>
                <p className="mt-2 flex items-center gap-2 text-sm text-app-subtle">
                  <Star size={16} className="text-amber-500" />
                  {vehicle.rating} rating from {vehicle.reviewsCount} reviews
                </p>
              </div>
              <div className="rounded-[1.5rem] bg-emerald-500/15 px-4 py-3 text-right">
                <p className="text-sm text-app-subtle">From</p>
                <p className="text-2xl font-semibold text-app-primary">Rs {vehicle.prices.day}/wk</p>
              </div>
            </div>

            <div className="mt-5 grid gap-3 sm:grid-cols-2">
              {vehicle.features.map((feature) => (
                <div key={feature} className="flex items-center gap-3 rounded-2xl border border-app-border bg-app-card p-3">
                  <div className="rounded-xl bg-app-card p-2 text-app-primary">
                    <Check size={16} />
                  </div>
                  <span className="text-sm text-app-text">{feature}</span>
                </div>
              ))}
            </div>

            <div className="mt-5 rounded-3xl border border-app-border bg-app-card p-4 text-sm text-app-subtle">
              <div className="flex items-center gap-2 text-app-text">
                <MapPin size={16} />
                Pickup location
              </div>
              <p className="mt-2 text-app-text font-medium">{vehicle.pickupLocation}</p>
              
              <div className="flex items-center gap-2 text-app-text mt-4">
                <MapPin size={16} />
                Drop location
              </div>
              <p className="mt-2 text-app-text font-medium">{vehicle.dropLocation}</p>

              <p className="mt-3 text-xs text-app-subtle border-t border-app-border pt-3">{vehicle.pickupNote}</p>
            </div>
          </section>

          <VehicleSpecs vehicle={vehicle} />
        </div>

        <div className="space-y-6">
          <section className="surface-card p-5">
            <h3 className="text-lg font-semibold text-app-text">Booking-ready pricing</h3>
            <p className="mt-2 text-sm leading-6 text-app-subtle">
              Final pricing will be revalidated by the backend, but the UI uses a shared calculation utility from day one.
            </p>
            <div className="mt-4 rounded-3xl border border-app-border bg-app-card p-4">
              <div className="flex items-center justify-between text-sm text-app-subtle">
                <span>Monthly price</span>
                <span className="font-medium text-app-text">Rs {vehicle.prices.hour}</span>
              </div>
              <div className="mt-3 flex items-center justify-between text-sm text-app-subtle">
                <span>Weekly price</span>
                <span className="font-medium text-app-text">Rs {vehicle.prices.day}</span>
              </div>
              <div className="mt-3 flex items-center justify-between text-sm text-app-subtle">
                <span>
                  Security deposit
                  <span className="block text-[11px] font-semibold text-emerald-500">Refundable after completion</span>
                </span>
                <span className="font-medium text-app-text">Rs {vehicle.deposit}</span>
              </div>
            </div>
            {vehicle.isOutOfStock && (
              <p className="mt-5 rounded-2xl border border-red-500/30 bg-red-500/10 p-3 text-sm text-red-500">
                This scoot is out of stock right now. You can browse, but booking opens once a unit is available again.
              </p>
            )}
            <Button className="mt-5 w-full" disabled={vehicle.isOutOfStock} onClick={handleBookNow}>
              {vehicle.isOutOfStock ? "Out of stock" : "Book now"}
            </Button>
          </section>
        </div>
      </div>
    </main>
  );
};

export default VehicleDetailsPage;
