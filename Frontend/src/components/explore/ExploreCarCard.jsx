import { Heart, Settings2, User } from "lucide-react";
import { Link } from "react-router-dom";

const ExploreCarCard = ({ car }) => {
  const categoryName = typeof car?.category === 'object' ? (car?.category?.name || "Scooter") : (car?.category || "Scooter");
  const displayPrice = car?.prices?.day || car?.price || car?.prices?.hour || 0;

  return (
    <Link
      to={`/user/vehicles/${car.id}`}
      className={`block w-full bg-app-card rounded-[20px] border border-app-border shadow-sm p-3.5 hover:shadow-md hover:-translate-y-0.5 transition-all duration-300 relative group ${car.isOutOfStock ? "opacity-60" : ""}`}
    >
      {car.isOutOfStock && (
        <span className="absolute top-3 left-3 z-10 bg-red-500/15 text-red-500 text-[9px] font-bold px-2 py-1 rounded-md">
          Out of stock
        </span>
      )}
      <button
        onClick={(e) => {
          e.preventDefault();
          // Toggle favourite logic here
        }}
        className="absolute top-3 right-3 z-10 w-7 h-7 flex items-center justify-center bg-app-card rounded-full shadow-sm border border-app-border active:scale-90 transition-transform"
      >
        <Heart size={14} className="text-gray-300 hover:text-[#D1FF42] transition-colors" />
      </button>

      <div className="h-[100px] mb-3 flex items-center justify-center pt-2">
        <img
          src={car.image || "/assets/category/image.png"}
          alt={car.name}
          className="h-full object-contain drop-shadow-md group-hover:scale-105 transition-transform duration-300"
          onError={(e) => {
            e.currentTarget.src = "/assets/category/image.png";
          }}
        />
      </div>

      <div>
        <h3 className="text-[13px] font-bold text-app-text mb-0.5 truncate">{car.name}</h3>
        <p className="text-[10px] text-app-subtle mb-3">{categoryName}</p>

        <div className="flex items-center gap-3 text-[10px] text-app-subtle mb-4">
          <div className="flex items-center gap-1">
            <User size={12} className="text-app-subtle" />
            <span>{car.seats || 2} Seats</span>
          </div>
          <div className="flex items-center gap-1">
            <Settings2 size={12} className="text-app-subtle" />
            <span>{car.transmission || "Twist & Go"}</span>
          </div>
        </div>

        <div className="flex items-end justify-between">
          <div>
            <p className="text-[15px] font-bold text-[#D1FF42] leading-none">
              ₹{Number(displayPrice).toLocaleString("en-IN")}
              <span className="text-[10px] text-app-subtle font-medium ml-0.5">/ day</span>
            </p>
          </div>
          {car.discount && (
            <div className="bg-[#13301F] text-[#16A34A] text-[9px] font-bold px-2 py-1 rounded-md">
              {car.discount}
            </div>
          )}
        </div>
      </div>
    </Link>
  );
};

export default ExploreCarCard;
