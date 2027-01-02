import React, { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import PageHeader from '@/shared/components/admin/PageHeader';
import StatusBadge from '@/shared/components/admin/StatusBadge';
import { Button } from '@/shared/components/ui/Button';
import Modal from '@/shared/components/ui/Modal';
import Pagination from '@/shared/components/ui/Pagination';
import { PlusIcon as Plus, EyeIcon as Eye, SquarePenIcon as Edit3, ArchiveIcon as Trash2, SearchIcon as Search, BatteryIcon as Battery, MapPinIcon as MapPin, BookmarkIcon as Tag, LayersIcon as Layers } from 'lucide-animated';
import { cn } from '@/lib/utils';
import { adminService } from '../services/adminService';
import { WriteOnly } from '../context/AdminAccessContext';

const FILTERS = ['All', 'Available', 'Booked', 'Maintenance', 'Inactive'];

export default function AdminEVs() {
  const navigate = useNavigate();
  const [searchTerm, setSearchTerm] = useState('');
  const [activeFilter, setActiveFilter] = useState('All');
  const [scooties, setScooties] = useState([]);
  const [selectedScooty, setSelectedScooty] = useState(null);
  const [loading, setLoading] = useState(true);

  // Pagination State
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(12);
  const [total, setTotal] = useState(0);
  const [totalPages, setTotalPages] = useState(1);
  const [statusCounts, setStatusCounts] = useState({});

  const fetchVehicles = async () => {
    try {
      setLoading(true);
      const params = {
        page,
        limit: pageSize,
        search: searchTerm || undefined,
        status: activeFilter !== 'All' ? activeFilter.toUpperCase() : undefined,
      };
      const res = await adminService.getVehicles(params);
      const data = res?.data || res?.items || (Array.isArray(res) ? res : []);
      const meta = res?.meta || {};
      
      const mappedVehicles = (data || []).map(v => ({
        id: v._id,
        rawId: v._id,
        plate: v.plateNumber || 'Pending',
        model: v.model || v.name,
        name: v.name,
        brand: v.brand,
        type: v.type,
        battery: v.batteryPercent ?? 100,
        batteryCapacity: v.batteryCapacity || 'N/A',
        rangeKm: v.rangeKm || 0,
        category: v.category?.name || 'Standard',
        zone: v.zone?.name || 'Unassigned',
        location: v.location || 'N/A',
        pricePerDay: v.pricePerDay || 0,
        pricePerHour: v.pricePerHour || 0,
        securityDeposit: v.securityDeposit || 0,
        totalStock: v.totalStock ?? 1,
        availableStock: v.availableStock ?? 1,
        bookedStock: Math.max(0, (v.totalStock ?? 1) - (v.availableStock ?? 1)),
        stockStatus: v.stockStatus || (v.availableStock === 0 ? 'OUT_OF_STOCK' : 'IN_STOCK'),
        status: v.status ? (v.status.charAt(0).toUpperCase() + v.status.slice(1).toLowerCase()) : 'Available',
        image: v.images && v.images.length > 0 ? (v.images.find(img => img.isPrimary)?.url || v.images[0].url) : null,
        features: v.features || [],
      }));
      
      setScooties(mappedVehicles);
      setTotal(meta.total ?? mappedVehicles.length);
      setTotalPages(meta.totalPages ?? (Math.ceil((meta.total ?? mappedVehicles.length) / pageSize) || 1));
      setStatusCounts(meta.statusCounts || {});
    } catch (error) {
      console.error("Failed to load vehicles", error);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    fetchVehicles();
  }, [page, pageSize, activeFilter]);

  // Debounce search
  useEffect(() => {
    const timer = setTimeout(() => {
      setPage(1);
      fetchVehicles();
    }, 400);
    return () => clearTimeout(timer);
  }, [searchTerm]);

  const handleDeleteVehicle = async (id) => {
    if (!window.confirm("Are you sure you want to delete this EV from fleet?")) return;
    try {
      await adminService.deleteVehicle(id);
      setScooties(prev => prev.filter(s => s.id !== id));
      if (selectedScooty?.id === id) setSelectedScooty(null);
    } catch (error) {
      console.error("Failed to delete vehicle", error);
      alert(error.response?.data?.message || "Failed to delete vehicle");
    }
  };

  // Counts come from the server so they cover every page, not just the one loaded.
  const getCount = (status) => statusCounts[status.toUpperCase()] ?? 0;

  return (
    <div className="space-y-6 pb-8 max-w-7xl mx-auto">
      <PageHeader 
        title="All Scooties" 
        description="Manage your entire fleet of EVs, stock counts, and zone allocations."
        actions={
          <WriteOnly>
            <Button 
              onClick={() => navigate('/admin/evs/new')}
              className="flex items-center gap-2 bg-[#ea580c] hover:bg-[#c2410c] text-white border-none shadow-sm cursor-pointer"
            >
              <Plus size={16} /> Add Scooty
            </Button>
          </WriteOnly>
        }
      />
      
      {/* Search and Filters */}
      <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm space-y-4">
        <div className="flex items-center bg-gray-50 rounded-lg px-4 py-2 border border-gray-200">
          <Search className="text-gray-400 mr-3" size={20} />
          <input 
            type="text" 
            placeholder="Search by license plate or model..." 
            className="w-full bg-transparent border-none outline-none text-gray-700"
            value={searchTerm}
            onChange={(e) => setSearchTerm(e.target.value)}
          />
        </div>

        <div className="flex flex-wrap gap-2">
          {FILTERS.map(filter => (
            <button
              key={filter}
              onClick={() => setActiveFilter(filter)}
              className={cn(
                "px-4 py-1.5 rounded-full text-sm font-medium transition-colors border",
                activeFilter === filter 
                  ? "bg-blue-50 text-blue-700 border-blue-200" 
                  : "bg-white text-gray-600 border-gray-200 hover:bg-gray-50"
              )}
            >
              {filter} <span className="ml-1.5 opacity-60 text-xs">({getCount(filter)})</span>
            </button>
          ))}
        </div>
      </div>

      {/* Grid of EV Cards */}
      {loading ? (
        <div className="p-8 text-center text-gray-500">Loading fleet...</div>
      ) : (
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-6">
        {scooties.map((scooty) => (
          <div key={scooty.id} className="bg-indigo-50/30 rounded-xl border border-indigo-100 shadow-sm overflow-hidden flex flex-col">
            
            {/* Image Section */}
            <div className="h-36 w-full bg-white flex items-center justify-center p-2 border-b border-gray-100 relative">
              {scooty.image ? (
                <img 
                  src={scooty.image.startsWith('http') ? scooty.image : `http://localhost:5000${scooty.image}`} 
                  alt={scooty.model} 
                  className="h-full object-contain mix-blend-multiply" 
                />
              ) : (
                <div className="text-gray-300 flex flex-col items-center">
                  <span className="text-xs font-semibold">No Image</span>
                </div>
              )}

              {/* Stock Badge Overlay */}
              <div className="absolute top-2 right-2">
                <span className={`px-2.5 py-1 rounded-full text-[10px] font-extrabold shadow-sm border ${
                  scooty.availableStock === 0
                    ? 'bg-red-500 text-white border-red-600'
                    : scooty.availableStock < 3
                    ? 'bg-amber-500 text-white border-amber-600'
                    : 'bg-emerald-600 text-white border-emerald-700'
                }`}>
                  {scooty.availableStock === 0 ? 'Out of Stock' : `Stock: ${scooty.availableStock} Available`}
                </span>
              </div>
            </div>
            
            {/* Card Header */}
            <div className="p-5 pb-4 border-b border-gray-100 flex justify-between items-start">
              <div>
                <h3 className="text-lg font-bold text-gray-900 leading-tight">{scooty.plate}</h3>
                <p className="text-sm text-gray-500 mt-0.5">{scooty.model}</p>
              </div>
              <div className="flex items-center gap-2 text-black">
                <button 
                  onClick={() => setSelectedScooty(scooty)}
                  className="p-1.5 hover:bg-gray-200 rounded-md transition-colors"
                  title="View Vehicle"
                >
                  <Eye size={16} strokeWidth={2.5} />
                </button>
                <WriteOnly>
                  <button 
                    onClick={() => navigate(`/admin/evs/${scooty.id}`)}
                    className="p-1.5 hover:bg-gray-100 text-blue-600 rounded-md transition-colors"
                    title="Edit Vehicle & Stock"
                  >
                    <Edit3 size={16} strokeWidth={2.5} />
                  </button>
                </WriteOnly>
                <WriteOnly>
                  <button 
                    onClick={() => handleDeleteVehicle(scooty.id)}
                    className="p-1.5 hover:bg-red-100 text-red-600 rounded-md transition-colors"
                    title="Delete Vehicle"
                  >
                    <Trash2 size={16} strokeWidth={2.5} />
                  </button>
                </WriteOnly>
              </div>
            </div>

            {/* Card Body - Details */}
            <div className="p-5 space-y-3 flex-1">
              <div className="flex items-center justify-between">
                <div className="flex items-center text-gray-500 text-sm gap-2">
                  <Layers size={16} className="text-orange-500" /> Fleet Stock
                </div>
                <span className="font-bold text-gray-900 text-sm">{scooty.availableStock} / {scooty.totalStock} Units</span>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center text-gray-500 text-sm gap-2">
                  <Layers size={16} className="text-blue-500" /> Booked
                </div>
                <span className="font-bold text-blue-700 text-sm">{scooty.bookedStock} Units</span>
              </div>

              <div className="flex items-center justify-between">
                <div className="flex items-center text-gray-500 text-sm gap-2">
                  <Tag size={16} /> Category
                </div>
                <span className="font-semibold text-gray-900 text-sm">{scooty.category}</span>
              </div>
              
              <div className="flex items-center justify-between">
                <div className="flex items-center text-gray-500 text-sm gap-2">
                  <MapPin size={16} /> Zone
                </div>
                <span className="font-semibold text-gray-900 text-sm">{scooty.zone}</span>
              </div>
              
              <div className="flex items-center justify-between">
                <div className="flex items-center text-gray-500 text-sm gap-2">
                  <Battery size={16} className={scooty.battery < 20 ? 'text-red-500' : 'text-green-500'} /> Battery
                </div>
                <div className="flex items-center gap-2">
                  <div className="w-16 h-2 bg-gray-100 rounded-full overflow-hidden">
                    <div 
                      className={cn("h-full rounded-full", scooty.battery < 20 ? 'bg-red-500' : scooty.battery < 50 ? 'bg-yellow-500' : 'bg-green-500')} 
                      style={{ width: `${scooty.battery}%` }}
                    />
                  </div>
                  <span className="font-semibold text-gray-900 text-sm">{scooty.battery}%</span>
                </div>
              </div>
            </div>

            {/* Card Footer (Status) */}
            <div className="bg-gray-50 px-5 py-3 border-t border-gray-100 flex items-center justify-between">
              <span className="text-xs text-gray-500 font-medium">ID: {scooty.id.substring(0, 8).toUpperCase()}</span>
              <StatusBadge status={scooty.status} />
            </div>
            
          </div>
        ))}
        
        {scooties.length === 0 && (
          <div className="col-span-full py-12 text-center text-gray-500 font-medium">
            No scooties found matching your current search or filters.
          </div>
        )}
      </div>
      )}

      {/* Pagination Bar */}
      <div className="bg-white p-4 rounded-xl border border-gray-100 shadow-sm">
        <Pagination
          page={page}
          totalPages={totalPages}
          total={total}
          pageSize={pageSize}
          onPageChange={(p) => setPage(p)}
          onPageSizeChange={(s) => { setPageSize(s); setPage(1); }}
          loading={loading}
        />
      </div>

      {/* Overview Modal */}
      <Modal
        isOpen={!!selectedScooty}
        onClose={() => setSelectedScooty(null)}
        title="Vehicle Details"
        size="md"
        accent={false}
      >
        {selectedScooty && (
          <div className="space-y-4">
            <div className="bg-gray-50 p-4 rounded-xl border border-gray-100 flex justify-between items-center">
              <div>
                <h3 className="text-lg font-bold text-gray-900">{selectedScooty.plate}</h3>
                <p className="text-sm text-gray-500">{selectedScooty.model}</p>
              </div>
              <StatusBadge status={selectedScooty.status} />
            </div>

            <div className="space-y-3 bg-white p-4 rounded-xl border border-gray-100 shadow-sm text-sm overflow-y-auto max-h-[60vh] no-scrollbar">
              <div className="flex justify-between border-b pb-2 bg-orange-50/50 p-2 rounded-lg">
                <span className="text-orange-900 font-bold">📦 Total Stock Units</span>
                <span className="font-black text-orange-900">{selectedScooty.totalStock} Units</span>
              </div>
              <div className="flex justify-between border-b pb-2 bg-emerald-50/50 p-2 rounded-lg">
                <span className="text-emerald-900 font-bold">📦 Available Stock Units</span>
                <span className="font-black text-emerald-900">{selectedScooty.availableStock} Units</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-gray-500 font-medium">Vehicle ID</span>
                <span className="font-semibold text-gray-900">{selectedScooty.id}</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-gray-500 font-medium">Brand & Model</span>
                <span className="font-semibold text-gray-900">{selectedScooty.brand} {selectedScooty.model}</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-gray-500 font-medium">Category</span>
                <span className="font-semibold text-gray-900">{selectedScooty.category}</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-gray-500 font-medium">Zone</span>
                <span className="font-semibold text-gray-900">{selectedScooty.zone}</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-gray-500 font-medium">Location</span>
                <span className="font-semibold text-gray-900">{selectedScooty.location}</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-gray-500 font-medium">Daily Rate</span>
                <span className="font-semibold text-gray-900">₹{selectedScooty.pricePerDay}/day</span>
              </div>
              <div className="flex justify-between border-b pb-2">
                <span className="text-gray-500 font-medium">Hourly Rate</span>
                <span className="font-semibold text-gray-900">₹{selectedScooty.pricePerHour}/hr</span>
              </div>
            </div>

            <div className="flex justify-end gap-3 pt-2">
              <WriteOnly>
                <Button variant="outline" onClick={() => {
                  const sId = selectedScooty.id;
                  setSelectedScooty(null);
                  navigate(`/admin/evs/${sId}`);
                }}>Edit Stock & Details</Button>
              </WriteOnly>
              <Button variant="primary" onClick={() => setSelectedScooty(null)}>Close</Button>
            </div>
          </div>
        )}
      </Modal>

    </div>
  );
}
