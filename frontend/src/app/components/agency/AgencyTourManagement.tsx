import { customerTourPreview } from "@/app/lib/tourEditorPreview";
import { TRAVEL_STYLES } from "@/app/data/travelStyles";
import { supplierKind, supplierLabel, supplierTag } from "@/app/lib/supplierLabel";
import { suggestTourCode } from "@/app/lib/tourCode";
import { normalizeDesignHosts, hasDesignPartners } from "@/app/lib/designAlliance";
import { NotificationMessage } from "@/app/components/ui/NotificationMessage";
import { toast } from "@/app/lib/notifications";
import * as XLSX from "xlsx";
import { ATTRACTION_TEMPLATE_ROWS, parseAttractionRows } from "@/app/lib/attractionImport";
import { parsePolicySheets, POLICY_TEMPLATE } from "@/app/lib/policyImport";
import { confirmAction } from "@/app/lib/notificationDialogs";
import { validateTourForm, tourSaveErrorMessage, tourFormTabLabels, type TourFormIssue } from "@/app/lib/tourFormValidation";
import { VietnameseMoneyInput } from "@/app/components/ui/VietnameseMoneyInput";
import { TourTimeInput } from "@/app/components/ui/TourTimeInput";
import { compareTourCreation, emptyTourDays, publicTourSaveState, tourStatusOrder } from "@/app/lib/tourEditorDefaults";
import { DeferredImageUploads } from "@/app/lib/deferredImageUploads";
import { orderTimeline, moveTimeline, appendTimeline } from "@/app/lib/tourTimelineOrder";
import { useServiceCatalogue } from "@/app/contexts/ServiceCatalogue";
import { agencySuppliers, createAgencySupplier, updateAgencySupplier, type AgencySupplier } from "@/app/services/wf02Tours";
import { editTourIdFromHash } from "@/app/services/aiTourDraft";
import { useState, useRef, useEffect } from "react";
import {
  Tour,
  TourCompany,
  Service,
  DailyItinerary,
  TourPriceRow,
  TourMeal,
  TourAlternativeMeal,
  TourHotel,
  TourAlternativeHotel,
  Location,
  TourVersion,
  TourCoHost,
  CustomTourRequest,
  OwnedTextItem,
} from "@/app/types";

function initOwnedText(
  owned: OwnedTextItem[] | undefined,
  fallback: string[] | undefined,
  defaults: string[],
  prefix: string,
  defaultOwnerId: string,
): OwnedTextItem[] {
  if (owned && owned.length > 0) {
    return owned.map((x, i) => ({
      id: x.id || `${prefix}-${i}`,
      text: x.text,
      agencyId: x.agencyId || defaultOwnerId,
    }));
  }
  const source = fallback && fallback.length > 0 ? fallback : defaults;
  return source.map((text, i) => ({
    id: `${prefix}-${i}`,
    text,
    agencyId: defaultOwnerId,
  }));
}
import {
  Plus,
  Edit,
  Trash2,
  Copy,
  Package,
  MapPin,
  Clock,
  Users,
  Star,
  Banknote,
  Building2,
  Calendar,
  Sparkles,
  Utensils,
  CheckCircle,
  XCircle,
  Info,
  ChevronDown,
  ChevronUp,
  X,
  Upload,
  Image as ImageIcon,
  Check,
  Eye,
  RefreshCw,
  GripVertical,
  ArrowUp,
  ArrowDown,
  ArrowLeft,
  Sun,
  LayoutGrid,
  List,
  Search,
  Download,
  FileSpreadsheet,
  FileText,
  CheckCircle2,
  ToggleLeft,
  ToggleRight,
  AlertTriangle,
  EyeOff,
  Handshake,
  UserPlus,
  Tag,
  Lock,
  Zap,
} from "lucide-react";
import { mockTourCompanies } from "@/app/data/mockData";
import { serviceAddress } from "@/app/lib/tourServiceAddress";
import { getSuggestionsByDestination } from "@/app/data/destinationCatalog";
import {
  VIETNAM_PROVINCES,
  getProvinceName,
  searchVietnamProvinces,
  suggestProvincesFromDestinationText,
} from "@/app/data/vietnamProvinces";
import { Button } from "@/app/components/ui/button";
import {
  AlertDialog,
  AlertDialogContent,
  AlertDialogHeader,
  AlertDialogFooter,
  AlertDialogTitle,
  AlertDialogDescription,
  AlertDialogAction,
  AlertDialogCancel,
} from "@/app/components/ui/alert-dialog";
import { TourDetailPage } from "@/app/components/user/TourDetailPage";
import { Label } from "@/app/components/ui/label";
import { Input } from "@/app/components/ui/input";
import { Textarea } from "@/app/components/ui/textarea";
import { TourVersionHistoryModal } from "@/app/components/agency/TourVersionHistoryModal";
import { ServiceBlogDetailModal } from "@/app/components/service/ServiceBlogDetailModal";
import { CustomRequestDetailModal } from "@/app/components/common/CustomRequestDetailModal";
import { DesignTourPricingTable } from "./DesignTourPricingTable";

// Legacy fixture IDs are not rows in the Provider catalogue (the API uses numeric IDs).
// Keep their price/details as an Agency supplier snapshot instead of posting a fake serviceId.
const normalizeLegacyService = <T extends {
  serviceId?: string; supplierSource?: "PLATFORM_PARTNER" | "AGENCY_SUPPLIER";
  supplier?: TourHotel["supplier"]; providerName?: string; isCustom?: boolean;
  address?: string; description?: string;
}>(item: T, referencePrice?: number, area?: string): T =>
  item.serviceId && !/^\d+$/.test(item.serviceId)
    ? {
      ...item, serviceId: undefined, supplierSource: "AGENCY_SUPPLIER",
      supplier: item.supplier || {
        address: item.address || area, area,
        referencePrice: referencePrice || 0, conditions: item.description
      },
      providerName: "Nhà cung cấp của agency", isCustom: true
    }
    : item;

export interface AgencyTourManagementProps {
  tours: Tour[];
  company: TourCompany;
  onCreateTour: (tour: Omit<Tour, "id">) => void | Promise<unknown>;
  onEditTour: (tourId: string, tour: Partial<Tour>) => void | Promise<unknown>;
  onDeleteTour: (tourId: string) => void | Promise<unknown>;
  onDuplicateTour?: (tourId: string, name: string) => Promise<void>;
}

// Kiểu hành động cần hiển thị hộp thoại xác nhận đẹp mắt
type ConfirmActionType = "duplicate" | "hide" | "publish" | "delete";

interface PendingAction {
  type: ConfirmActionType;
  tour: Tour;
}

export function AgencyTourManagement({
  tours,
  company,
  onCreateTour,
  onEditTour,
  onDeleteTour,
  onDuplicateTour,
}: AgencyTourManagementProps) {
  const services = useServiceCatalogue();
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [versionTour, setVersionTour] = useState<Tour | null>(null);
  const [editingTour, setEditingTour] = useState<Tour | null>(null);
  const [copiedNotice, setCopiedNotice] = useState<string | null>(null);

  // Hộp thoại xác nhận UI cao cấp (AlertDialog) cho các hành động: Nhân bản, Ẩn/Hiện, Xóa
  const [pendingAction, setPendingAction] = useState<PendingAction | null>(
    null,
  );

  // Trang xem chi tiết tour riêng biệt (không mở popup)
  const [viewingTour, setViewingTour] = useState<Tour | null>(null);

  // Chế độ xem & Bộ lọc
  const [viewMode, setViewMode] = useState<"grid" | "table">("grid");
  const [searchQuery, setSearchQuery] = useState("");
  const [provinceFilter, setProvinceFilter] = useState<string>("all");
  const [statusFilter, setStatusFilter] = useState<
    "all" | "published" | "hidden"
  >("all");
  const [sortBy, setSortBy] = useState<
    "newest" | "status" | "price-asc" | "price-desc" | "rating" | "bookings"
  >("newest");
  const [selectedTourIds, setSelectedTourIds] = useState<string[]>([]);
  const [currentPage, setCurrentPage] = useState(1);
  const TOUR_PAGE_SIZE = 9;

  // UC-038: cửa sổ AI lưu tour nháp rồi chuyển tới #/agency/tours?edit=<id>; mở trang sửa khi danh sách đã có tour đó.
  const [pendingEditId, setPendingEditId] = useState<string | null>(() => editTourIdFromHash());
  useEffect(() => {
    const onHash = () => setPendingEditId(editTourIdFromHash());
    window.addEventListener("hashchange", onHash);
    return () => window.removeEventListener("hashchange", onHash);
  }, []);
  useEffect(() => {
    if (!pendingEditId) return;
    const target = tours.find((t) => String(t.id) === pendingEditId);
    if (!target) return;
    setViewingTour(null);
    setShowCreateModal(false);
    setEditingTour(target);
    setPendingEditId(null);
    // Bỏ ?edit= để tải lại trang hoặc bấm Back không mở lại trang sửa.
    window.history.replaceState(null, "", "#/agency/tours");
  }, [pendingEditId, tours]);

  const isApproved = company.status === "approved";

  // LOẠI BỎ TOUR THIẾT KẾ RIÊNG VÀ TOUR ĐÃ XÓA (chỉ giữ lại tour cứng)
  const publicTours = tours.filter(
    (t) =>
      !t.is_request &&
      !t.customRequestId &&
      t.tourType !== "custom_request" &&
      !t.targetUserId &&
      !t.targetCustomerName &&
      !(t.tourCode || "").trim().toUpperCase().startsWith("TC-") &&
      !(t.name || "").trim().toLowerCase().startsWith("tour riêng:") &&
      (t.status as any) !== "deleted",
  );

  const isTourPublished = (t: Tour) =>
    (t.status === "completed" || t.status === "published" || !t.status) &&
    t.visibility !== "hidden";

  const publishedCount = publicTours.filter(isTourPublished).length;
  const hiddenCount = publicTours.filter((t) => !isTourPublished(t)).length;

  // Lọc và sắp xếp danh sách tour cứng
  const filteredTours = publicTours
    .filter((t) => {
      if (statusFilter === "published" && !isTourPublished(t)) return false;
      if (statusFilter === "hidden" && isTourPublished(t)) return false;

      // Tìm kiếm theo Tên tour, Mã tour, Điểm đến
      if (searchQuery.trim()) {
        const q = searchQuery.toLowerCase();
        const matchName = t.name.toLowerCase().includes(q);
        const matchCode = (t.tourCode || "").toLowerCase().includes(q);
        const matchDest = (t.destination || "").toLowerCase().includes(q);
        const matchProvince = (t.provinceCodes || []).some(
          (code) =>
            code.toLowerCase().includes(q) ||
            getProvinceName(code).toLowerCase().includes(q),
        );
        if (!matchName && !matchCode && !matchDest && !matchProvince)
          return false;
      }

      if (
        provinceFilter !== "all" &&
        !(t.provinceCodes || []).includes(provinceFilter)
      ) {
        return false;
      }

      return true;
    })
    .sort((a, b) => {
      if (sortBy === "price-asc") return a.price - b.price;
      if (sortBy === "price-desc") return b.price - a.price;
      if (sortBy === "rating") return (b.rating || 0) - (a.rating || 0);
      if (sortBy === "bookings") return (b.bookings || 0) - (a.bookings || 0);
      if (sortBy === "status") return tourStatusOrder(a) - tourStatusOrder(b) || compareTourCreation(a, b);
      return compareTourCreation(a, b);
    });

  useEffect(() => {
    setCurrentPage(1);
  }, [searchQuery, provinceFilter, statusFilter, sortBy]);

  const totalPages = Math.max(1, Math.ceil(filteredTours.length / TOUR_PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);
  const paginatedTours = filteredTours.slice(
    (safePage - 1) * TOUR_PAGE_SIZE,
    safePage * TOUR_PAGE_SIZE,
  );

  // Xử lý thực thi hành động sau khi người dùng xác nhận trên AlertDialog
  const handleExecuteConfirmedAction = async () => {
    if (!pendingAction) return;
    const { type, tour } = pendingAction;

    if (type === "duplicate") {
      const newTourCode = `T${Date.now().toString().slice(-4)}`;
      if (!onDuplicateTour) throw new Error("Không thể nhân bản tour.");
      await onDuplicateTour(tour.id, tour.name + " (Bản sao)");
      setCopiedNotice(
        `Đã nhân bản thành công "${tour.name}" thành bản sao mới!`,
      );
    } else if (type === "hide") {
      await onEditTour(tour.id, { visibility: "hidden" });
      setCopiedNotice(
        `Đã tạm ẩn tour "${tour.name}". Khách hàng sẽ không tìm thấy tour trên sàn.`,
      );
    } else if (type === "publish") {
      if (!tour.provinceCodes || tour.provinceCodes.length === 0) {
        setPendingAction(null);
        toast.warning(
          `Tour "${tour.name}" chưa chọn "Tỉnh/thành tour đi qua". Hệ thống sẽ mở màn hình chỉnh sửa để bạn chọn ít nhất 1 tỉnh/thành trước khi đăng bán.`,
        );
        setEditingTour(tour);
        return;
      }
      await onEditTour(tour.id, { status: "completed", visibility: "public" });
      setCopiedNotice(
        `Đã mở bán lại tour "${tour.name}" công khai trên nền tảng TripOps.`,
      );
    } else if (type === "delete") {
      await onDeleteTour(tour.id);
      setCopiedNotice(`Đã lưu trữ tour "${tour.name}" khỏi hệ thống.`);
    }

    setPendingAction(null);
    setTimeout(() => setCopiedNotice(null), 3500);
  };

  // Bulk actions
  const handleSelectAll = () => {
    if (selectedTourIds.length === filteredTours.length) {
      setSelectedTourIds([]);
    } else {
      setSelectedTourIds(filteredTours.map((t) => t.id));
    }
  };

  const handleBulkToggleVisibility = (toVisibility: "public" | "hidden") => {
    selectedTourIds.forEach((id) => {
      onEditTour(id, { visibility: toVisibility, status: "completed" });
    });
    setCopiedNotice(
      `Đã cập nhật khả năng hiển thị ${selectedTourIds.length} tour đã chọn!`,
    );
    setSelectedTourIds([]);
    setTimeout(() => setCopiedNotice(null), 3000);
  };

  // 1. Nếu đang mở xem chi tiết tour -> Render trang TourDetailPage RIÊNG BIỆT (Toàn màn hình)
  if (viewingTour) {
    return (
      <div className="w-full bg-[#F0F9FF] min-h-screen">
        <TourDetailPage
          tour={viewingTour}
          services={services}
          currentUser={company as any}
          onBack={() => setViewingTour(null)}
        />
      </div>
    );
  }

  // 2. Nếu đang tạo mới hoặc chỉnh sửa tour -> Render trang TourFormPage RIÊNG BIỆT
  if (showCreateModal || !!editingTour) {
    return (
      <TourFormPage
        tour={editingTour}
        company={company}
        isCustomTour={false}
        onBack={() => {
          setShowCreateModal(false);
          setEditingTour(null);
        }}
        onSubmit={async (data) => {
          if (editingTour) {
            await onEditTour(editingTour.id, data);
            setEditingTour(null);
          } else {
            await onCreateTour(data as Omit<Tour, "id">);
            setShowCreateModal(false);
          }
        }}
      />
    );
  }

  // 3. Màn hình Quản Lý Tour chính
  return (
    <div className="space-y-6 w-full">
      {/* HEADER: TIÊU ĐỀ & NÚT TÁC VỤ */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-gray-900">Quản lý Tour</h2>
        </div>

        <div className="flex items-center gap-2.5">
          {/* Nút Tạo Tour mới */}
          <Button
            disabled={!isApproved}
            onClick={() => setShowCreateModal(true)}
            className="bg-[#075985] hover:bg-[#F97316] text-white text-xs font-bold flex items-center gap-1.5 h-9 shadow-xs transition-colors"
          >
            <Plus className="w-4 h-4" />
            <span>Tạo Tour mới</span>
          </Button>
        </div>
      </div>

      {/* TOOLBAR: TÌM KIẾM, SẮP XẾP, TABS TRẠNG THÁI & CHUYỂN VIEW LƯỚI / BẢNG */}
      <div className="space-y-3">
        <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3">
          {/* Ô tìm kiếm */}
          <div className="relative flex-1 max-w-md">
            <Search className="absolute left-3.5 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Tìm theo tên tour, mã tour (T001...), hoặc điểm đến..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full pl-10 pr-4 py-2 text-xs bg-white border border-[#CBD5E1] rounded-xl focus:outline-none focus:border-[#075985] transition-colors"
            />
            {searchQuery && (
              <button
                onClick={() => setSearchQuery("")}
                className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 hover:text-gray-600 p-0.5"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>

          <div className="flex items-center gap-2.5 self-end sm:self-auto flex-wrap">
            {/* Lọc theo Tỉnh/thành */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-gray-500 whitespace-nowrap">
                Tỉnh/thành:
              </span>
              <select
                value={provinceFilter}
                onChange={(e) => setProvinceFilter(e.target.value)}
                aria-label="Lọc tour theo tỉnh/thành"
                className="text-xs bg-white border border-[#CBD5E1] rounded-xl px-2.5 py-2 text-gray-700 font-medium focus:outline-none focus:border-[#075985]"
              >
                <option value="all">Tất cả tỉnh/thành</option>
                {VIETNAM_PROVINCES.map((prov) => (
                  <option key={prov.code} value={prov.code}>
                    {prov.name}
                  </option>
                ))}
              </select>
            </div>
            {/* Sắp xếp */}
            <div className="flex items-center gap-1.5">
              <span className="text-xs text-gray-500 whitespace-nowrap">
                Sắp xếp:
              </span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as any)}
                className="text-xs bg-white border border-[#CBD5E1] rounded-xl px-2.5 py-2 text-gray-700 font-medium focus:outline-none focus:border-[#075985]"
              >
                <option value="newest">Mới tạo nhất</option>
                <option value="status">Trạng thái: Mở bán → Tạm ẩn → Nháp</option>
                <option value="price-asc">Giá: Thấp đến cao</option>
                <option value="price-desc">Giá: Cao đến thấp</option>
                <option value="rating">Đánh giá cao nhất</option>
                <option value="bookings">Lượng khách đặt nhiều</option>
              </select>
            </div>

            {/* Chuyển đổi Lưới / Bảng */}
            <div className="flex items-center bg-gray-100 p-0.5 rounded-xl border border-gray-200">
              <button
                type="button"
                onClick={() => setViewMode("grid")}
                title="Chế độ Lưới (Grid View)"
                className={`p-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all ${viewMode === "grid"
                  ? "bg-white text-[#075985] shadow-xs"
                  : "text-gray-500 hover:text-gray-800"
                  }`}
              >
                <LayoutGrid className="w-4 h-4" />
                <span className="hidden sm:inline">Lưới</span>
              </button>
              <button
                type="button"
                onClick={() => setViewMode("table")}
                title="Chế độ Bảng (Table View)"
                className={`p-1.5 rounded-lg text-xs font-semibold flex items-center gap-1 transition-all ${viewMode === "table"
                  ? "bg-white text-[#075985] shadow-xs"
                  : "text-gray-500 hover:text-gray-800"
                  }`}
              >
                <List className="w-4 h-4" />
                <span className="hidden sm:inline">Bảng</span>
              </button>
            </div>
          </div>
        </div>

        {/* Tabs Phân Loại: Chỉ gồm các tour cứng (Tất cả, Đang đăng, Chưa đăng) */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#CBD5E1] pb-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              onClick={() => setStatusFilter("all")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${statusFilter === "all"
                ? "bg-[#075985] text-white shadow-xs"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
            >
              Tất cả ({publicTours.length})
            </button>
            <button
              onClick={() => setStatusFilter("published")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${statusFilter === "published"
                ? "bg-[#075985] text-white shadow-xs"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
            >
              Đang đăng ({publishedCount})
            </button>
            <button
              onClick={() => setStatusFilter("hidden")}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${statusFilter === "hidden"
                ? "bg-slate-700 text-white shadow-xs"
                : "bg-gray-100 text-gray-600 hover:bg-gray-200"
                }`}
            >
              Chưa đăng ({hiddenCount})
            </button>
          </div>

          {/* Thao tác chọn hàng loạt */}
          {selectedTourIds.length > 0 && (
            <div className="flex items-center gap-2 bg-[#E0F2FE] px-3 py-1 rounded-xl border border-[#075985]/30 animate-in fade-in">
              <span className="text-xs font-bold text-[#075985]">
                Đã chọn {selectedTourIds.length} tour:
              </span>
              <button
                onClick={() => handleBulkToggleVisibility("public")}
                className="text-[11px] font-semibold text-emerald-800 bg-emerald-100 px-2 py-0.5 rounded hover:bg-emerald-200"
              >
                Đăng tour
              </button>
              <button
                onClick={() => handleBulkToggleVisibility("hidden")}
                className="text-[11px] font-semibold text-slate-800 bg-slate-200 px-2 py-0.5 rounded hover:bg-slate-300"
              >
                Chưa đăng
              </button>
              <button
                onClick={() => setSelectedTourIds([])}
                className="text-[11px] text-slate-500 hover:text-slate-800 underline ml-1"
              >
                Bỏ chọn
              </button>
            </div>
          )}
        </div>
      </div>

      {copiedNotice && <NotificationMessage tone="success" message={copiedNotice} />}

      {!isApproved && (
        <div className="bg-amber-50 border border-amber-200 rounded-2xl p-4 text-xs text-amber-700">
          Công ty chưa được phê duyệt. Bạn cần được nền tảng phê duyệt để tạo và
          đăng tour.
        </div>
      )}

      {/* DANH SÁCH TOUR: HIỂN THỊ DẠNG LƯỚI HOẶC BẢNG */}
      {filteredTours.length === 0 ? (
        <div className="bg-white rounded-2xl border border-[#CBD5E1] p-16 text-center shadow-xs">
          <Package className="w-12 h-12 text-gray-300 mx-auto mb-3" />
          <p className="text-sm text-gray-500 font-medium">
            {statusFilter === "published"
              ? "Chưa có tour nào đang đăng"
              : statusFilter === "hidden"
                ? "Không có tour nào chưa đăng"
                : "Không tìm thấy tour nào phù hợp"}
          </p>
          {isApproved && (
            <Button
              className="mt-4 bg-[#075985] text-white"
              onClick={() => setShowCreateModal(true)}
            >
              Tạo tour mới ngay
            </Button>
          )}
        </div>
      ) : viewMode === "grid" ? (
        /* CHẾ ĐỘ LƯỚI (GRID VIEW) */
        <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5">
          {paginatedTours.map((tour) => {
            const isSelected = selectedTourIds.includes(tour.id);

            return (
              <div
                key={tour.id}
                className={`bg-white rounded-2xl border overflow-hidden hover:shadow-md transition-shadow flex flex-col justify-between group ${isSelected
                  ? "border-[#075985] ring-2 ring-[#075985]/20"
                  : "border-[#CBD5E1]"
                  }`}
              >
                <div>
                  {/* Ảnh bìa & Thẻ Tag */}
                  <div className="relative h-48 overflow-hidden bg-slate-100">
                    <img
                      src={
                        tour.image ||
                        (tour.images && tour.images[0]) ||
                        "https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=800"
                      }
                      alt={tour.name}
                      className="w-full h-full object-cover group-hover:scale-105 transition-transform duration-500"
                    />

                    {/* Checkbox chọn hàng loạt */}
                    <div className="absolute top-2.5 left-2.5 z-10">
                      <input
                        type="checkbox"
                        checked={isSelected}
                        onChange={() => {
                          setSelectedTourIds((prev) =>
                            isSelected
                              ? prev.filter((id) => id !== tour.id)
                              : [...prev, tour.id],
                          );
                        }}
                        className="w-4 h-4 rounded text-[#075985] bg-white/90 border-slate-300 focus:ring-0 cursor-pointer shadow-sm"
                      />
                    </div>

                    <div className="absolute top-2.5 right-2.5 bg-white/95 backdrop-blur-xs rounded-full px-2.5 py-1 flex items-center gap-1 shadow-sm">
                      <Star className="w-3.5 h-3.5 text-amber-400 fill-amber-400" />
                      <span className="text-xs font-bold text-slate-800">
                        {tour.rating ?? 0.0}
                      </span>
                    </div>

                    <div className="absolute top-2.5 left-9 flex items-center gap-1.5 flex-wrap">
                      <div className="bg-[#075985] text-white text-[11px] font-bold px-2.5 py-0.5 rounded-full shadow-sm">
                        {tour.tourCode || "T-NEW"}
                      </div>

                      {isTourPublished(tour) ? (
                        <div className="bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-sm">
                          Đang đăng
                        </div>
                      ) : (
                        <div className="bg-slate-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-sm">
                          Chưa đăng
                        </div>
                      )}
                    </div>

                    {tour.images && tour.images.length > 1 && (
                      <div className="absolute bottom-2.5 right-2.5 bg-black/60 backdrop-blur-xs text-white text-[10px] px-2 py-0.5 rounded-md font-semibold">
                        +{tour.images.length} ảnh
                      </div>
                    )}
                    {tour.operationPeriod && (
                      <div className="absolute bottom-2.5 left-2.5 bg-black/60 backdrop-blur-xs text-white text-[10px] px-2 py-0.5 rounded-md font-medium">
                        {tour.operationPeriod}
                      </div>
                    )}
                  </div>

                  {/* Nội dung thông tin Tour */}
                  <div className="p-4 space-y-3">
                    <h3
                      onClick={() => setViewingTour(tour)}
                      className="font-bold text-slate-900 text-sm leading-snug line-clamp-2 min-h-[38px] group-hover:text-[#075985] transition-colors cursor-pointer"
                      title="Bấm để xem trang chi tiết tour"
                    >
                      {tour.name}
                    </h3>

                    {/* Chi tiết tour */}
                    <div className="space-y-1.5 text-xs text-slate-600">
                      <div className="flex items-center gap-1.5">
                        <MapPin className="w-3.5 h-3.5 text-[#075985]" />
                        <span className="font-medium text-slate-800">
                          {tour.destination}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Clock className="w-3.5 h-3.5 text-[#075985]" />
                        <span>
                          {tour.duration} (
                          {tour.itinerary?.length ?? tour.numberOfDays ?? 0}{" "}
                          ngày lịch trình)
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <Users className="w-3.5 h-3.5 text-[#075985]" />
                        <span>
                          Quy mô đoàn: {tour.minGuests} – {tour.maxGuests} khách
                          (Nhận trọn đoàn)
                        </span>
                      </div>
                      {tour.highlights && tour.highlights.length > 0 && (
                        <p className="text-[11px] text-slate-500 line-clamp-1 italic pt-0.5">
                          ★ {tour.highlights.slice(0, 2).join(" • ")}
                        </p>
                      )}
                    </div>
                  </div>
                </div>

                {/* Footer thẻ: Giá & Các nút thao tác quản lý */}
                <div className="px-4 pb-4 pt-1">
                  <div className="flex items-center justify-between border-t border-slate-100 pt-3">
                    <div>
                      <p className="text-[10px] uppercase font-semibold text-slate-400">
                        Giá cơ bản từ
                      </p>
                      <p className="text-base font-extrabold text-[#075985]">
                        {tour.price.toLocaleString("vi-VN")}đ
                      </p>
                    </div>

                    <div className="flex items-center gap-1">
                      {/* Xem trang chi tiết tour riêng biệt */}
                      <button
                        type="button"
                        title="Xem trang chi tiết tour"
                        onClick={() => setViewingTour(tour)}
                        className="p-1.5 text-slate-600 hover:text-[#075985] hover:bg-[#F0F9FF] rounded-lg transition-colors"
                      >
                        <Eye className="w-4 h-4" />
                      </button>

                      {/* Nút hành động Đăng tour / Chuyển về Chưa đăng */}
                      <button
                        type="button"
                        title={
                          isTourPublished(tour)
                            ? "Chuyển về Chưa đăng"
                            : "Đăng tour lên sàn TripOps"
                        }
                        onClick={() => {
                          const actionType = isTourPublished(tour) ? "hide" : "publish";
                          setPendingAction({ type: actionType, tour });
                        }}
                        className={`p-1.5 rounded-lg transition-colors ${!isTourPublished(tour)
                          ? "text-slate-400 hover:text-emerald-700 hover:bg-emerald-50"
                          : "text-emerald-600 hover:text-slate-600 hover:bg-slate-100"
                          }`}
                      >
                        {!isTourPublished(tour) ? (
                          <ToggleLeft className="w-4 h-4 text-slate-400" />
                        ) : (
                          <ToggleRight className="w-4 h-4 text-emerald-600" />
                        )}
                      </button>

                      {/* Chỉnh sửa chi tiết tour */}
                      {tour.is_request && <button
                        type="button"
                        title="Lịch sử phiên bản"
                        onClick={() => setVersionTour(tour)}
                        className="p-2 text-blue-700"
                      >
                        Lịch sử
                      </button>}
                      <button
                        type="button"
                        title="Chỉnh sửa chi tiết tour"
                        onClick={() => setEditingTour(tour)}
                        className="p-1.5 text-slate-500 hover:text-[#075985] hover:bg-[#F0F9FF] rounded-lg transition-colors"
                      >
                        <Edit className="w-4 h-4" />
                      </button>

                      {/* Nhân bản tour (có hộp thoại xác nhận) */}
                      <button
                        type="button"
                        title="Nhân bản tour (Duplicate)"
                        onClick={() =>
                          setPendingAction({ type: "duplicate", tour })
                        }
                        className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg transition-colors"
                      >
                        <Copy className="w-4 h-4" />
                      </button>

                      {/* Xóa tour (có hộp thoại xác nhận) */}
                      <button
                        type="button"
                        title="Lưu trữ tour"
                        onClick={() =>
                          setPendingAction({ type: "delete", tour })
                        }
                        className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors"
                      >
                        <Trash2 className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        /* CHẾ ĐỘ BẢNG (TABLE VIEW) */
        <div className="bg-white rounded-2xl border border-[#CBD5E1] shadow-xs overflow-hidden">
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="bg-slate-50/80 border-b border-[#CBD5E1] text-[11px] font-bold text-slate-600 uppercase tracking-wider">
                  <th className="p-3.5 w-10 text-center">
                    <input
                      type="checkbox"
                      checked={
                        selectedTourIds.length === filteredTours.length &&
                        filteredTours.length > 0
                      }
                      onChange={handleSelectAll}
                      className="w-4 h-4 rounded text-[#075985] border-slate-300 cursor-pointer"
                    />
                  </th>
                  <th className="p-3.5">Mã & Tên Tour</th>
                  <th className="p-3.5">Điểm Đến</th>
                  <th className="p-3.5">Thời Lượng</th>
                  <th className="p-3.5">Quy Mô Nhận Đoàn</th>
                  <th className="p-3.5">Giá Sàn (VNĐ)</th>
                  <th className="p-3.5">Trạng Thái</th>
                  <th className="p-3.5 text-right">Thao Tác Quản Lý</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100">
                {paginatedTours.map((tour) => {
                  const isSelected = selectedTourIds.includes(tour.id);

                  return (
                    <tr
                      key={tour.id}
                      className={`hover:bg-slate-50/60 transition-colors ${isSelected ? "bg-[#F0F9FF]" : ""}`}
                    >
                      <td className="p-3.5 text-center">
                        <input
                          type="checkbox"
                          checked={isSelected}
                          onChange={() => {
                            setSelectedTourIds((prev) =>
                              isSelected
                                ? prev.filter((id) => id !== tour.id)
                                : [...prev, tour.id],
                            );
                          }}
                          className="w-4 h-4 rounded text-[#075985] border-slate-300 cursor-pointer"
                        />
                      </td>

                      <td className="p-3.5">
                        <div className="flex items-center gap-3">
                          <img
                            src={
                              tour.image ||
                              (tour.images && tour.images[0]) ||
                              "https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=800"
                            }
                            alt={tour.name}
                            className="w-12 h-12 rounded-xl object-cover border border-slate-200 shrink-0"
                          />
                          <div>
                            <div className="flex items-center gap-1.5 mb-0.5">
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-slate-100 text-[#075985]">
                                {tour.tourCode || "T-NEW"}
                              </span>
                              <span className="flex items-center text-[10px] text-amber-500 font-bold">
                                ★ {tour.rating ?? 0.0}
                              </span>
                            </div>
                            <p
                              onClick={() => setViewingTour(tour)}
                              className="font-bold text-slate-900 line-clamp-1 max-w-[280px] hover:text-[#075985] cursor-pointer"
                              title="Bấm để xem trang chi tiết tour"
                            >
                              {tour.name}
                            </p>
                          </div>
                        </div>
                      </td>

                      <td className="p-3.5">
                        <span className="text-slate-800 font-medium">
                          {tour.destination}
                        </span>
                      </td>

                      <td className="p-3.5">
                        <span className="text-slate-600">{tour.duration}</span>
                        <div className="text-[10px] text-slate-400">
                          ({tour.itinerary?.length ?? tour.numberOfDays ?? 0}{" "}
                          ngày lịch trình)
                        </div>
                      </td>

                      <td className="p-3.5">
                        <span className="font-semibold text-slate-700">
                          {tour.minGuests} – {tour.maxGuests} khách
                        </span>
                        <div className="text-[10px] text-slate-400">
                          Nhận trọn đoàn
                        </div>
                      </td>

                      <td className="p-3.5">
                        <span className="font-extrabold text-[#075985] text-sm">
                          {tour.price.toLocaleString("vi-VN")}đ
                        </span>
                      </td>

                      <td className="p-3.5">
                        {isTourPublished(tour) ? (
                          <span className="px-2 py-0.5 rounded-full bg-emerald-50 text-emerald-700 border border-emerald-200 text-[10px] font-bold">
                            Đang đăng
                          </span>
                        ) : (
                          <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 border border-slate-200 text-[10px] font-bold">
                            Chưa đăng
                          </span>
                        )}
                      </td>

                      <td className="p-3.5 text-right">
                        <div className="flex items-center justify-end gap-1">
                          <button
                            type="button"
                            title="Xem trang chi tiết tour"
                            onClick={() => setViewingTour(tour)}
                            className="p-1.5 text-slate-500 hover:text-[#075985] hover:bg-[#F0F9FF] rounded-lg"
                          >
                            <Eye className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            title={
                              isTourPublished(tour)
                                ? "Chuyển về Chưa đăng"
                                : "Đăng tour lên sàn TripOps"
                            }
                            onClick={() => {
                              const actionType = isTourPublished(tour) ? "hide" : "publish";
                              setPendingAction({ type: actionType, tour });
                            }}
                            className="p-1.5 text-slate-500 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg"
                          >
                            {!isTourPublished(tour) ? (
                              <ToggleLeft className="w-4 h-4 text-slate-400" />
                            ) : (
                              <ToggleRight className="w-4 h-4 text-emerald-600" />
                            )}
                          </button>
                          <button
                            type="button"
                            title="Chỉnh sửa chi tiết"
                            onClick={() => setEditingTour(tour)}
                            className="p-1.5 text-slate-500 hover:text-[#075985] hover:bg-[#F0F9FF] rounded-lg"
                          >
                            <Edit className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            title="Nhân bản tour (Duplicate)"
                            onClick={() =>
                              setPendingAction({ type: "duplicate", tour })
                            }
                            className="p-1.5 text-slate-400 hover:text-emerald-700 hover:bg-emerald-50 rounded-lg"
                          >
                            <Copy className="w-4 h-4" />
                          </button>
                          <button
                            type="button"
                            title="Lưu trữ tour"
                            onClick={() =>
                              setPendingAction({ type: "delete", tour })
                            }
                            className="p-1.5 text-slate-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg"
                          >
                            <Trash2 className="w-4 h-4" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {filteredTours.length > 0 && (
        <div className="flex flex-wrap items-center justify-between gap-3 pt-2 text-xs text-slate-600">
          <span>
            Hiển thị {(safePage - 1) * TOUR_PAGE_SIZE + 1}–
            {Math.min(safePage * TOUR_PAGE_SIZE, filteredTours.length)} /{" "}
            {filteredTours.length} tour (Trang {safePage}/{totalPages})
          </span>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              disabled={safePage <= 1}
              onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Trước
            </button>
            {Array.from({ length: totalPages }, (_, idx) => idx + 1).map((page) => (
              <button
                key={page}
                type="button"
                onClick={() => setCurrentPage(page)}
                className={`w-8 h-8 rounded-lg font-semibold border transition-colors ${page === safePage
                  ? "bg-[#075985] text-white border-[#075985]"
                  : "bg-white text-slate-700 border-slate-200 hover:bg-slate-50"
                  }`}
              >
                {page}
              </button>
            ))}
            <button
              type="button"
              disabled={safePage >= totalPages}
              onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
              className="px-3 py-1.5 rounded-lg border border-slate-200 bg-white font-semibold hover:bg-slate-50 disabled:opacity-40 disabled:cursor-not-allowed"
            >
              Sau
            </button>
          </div>
        </div>
      )}

      {/* ========================================================================= */}
      {/* HỘP THOẠI XÁC NHẬN HÀNH ĐỘNG (ALERT DIALOG UI CAO CẤP)                   */}
      {/* ========================================================================= */}
      <TourVersionHistoryModal
        isOpen={!!versionTour}
        tour={versionTour}
        onClose={() => setVersionTour(null)}

      />
      <AlertDialog
        open={!!pendingAction}
        onOpenChange={(open) => !open && setPendingAction(null)}
      >
        <AlertDialogContent tone={pendingAction?.type === "delete" ? "error" : pendingAction?.type === "publish" ? "success" : pendingAction?.type === "duplicate" ? "info" : "warning"} className="max-w-md min-w-0 overflow-x-hidden p-6 rounded-2xl bg-white shadow-xl border border-slate-200">
          <AlertDialogHeader className="min-w-0 space-y-3">
            {/* Header Icon & Title */}
            <div className="flex items-center gap-3">
              {pendingAction?.type === "delete" && (
                <div className="w-11 h-11 rounded-2xl bg-rose-100 text-rose-600 flex items-center justify-center shrink-0">
                  <Trash2 className="w-5 h-5" />
                </div>
              )}
              {pendingAction?.type === "hide" && (
                <div className="w-11 h-11 rounded-2xl bg-amber-100 text-amber-600 flex items-center justify-center shrink-0">
                  <EyeOff className="w-5 h-5" />
                </div>
              )}
              {pendingAction?.type === "publish" && (
                <div className="w-11 h-11 rounded-2xl bg-emerald-100 text-emerald-600 flex items-center justify-center shrink-0">
                  <Eye className="w-5 h-5" />
                </div>
              )}
              {pendingAction?.type === "duplicate" && (
                <div className="w-11 h-11 rounded-2xl bg-[#E0F2FE] text-[#075985] flex items-center justify-center shrink-0">
                  <Copy className="w-5 h-5" />
                </div>
              )}

              <div className="min-w-0">
                <AlertDialogTitle className="text-base font-bold text-slate-900 leading-snug">
                  {pendingAction?.type === "delete" &&
                    "Xác nhận xóa vĩnh viễn tour"}
                  {pendingAction?.type === "hide" &&
                    "Xác nhận tạm dừng mở bán tour"}
                  {pendingAction?.type === "publish" &&
                    "Xác nhận mở bán lại tour"}
                  {pendingAction?.type === "duplicate" &&
                    "Xác nhận nhân bản tour"}
                </AlertDialogTitle>
                <p className="text-xs text-slate-500 mt-0.5">
                  Mã tour:{" "}
                  <span className="font-bold text-slate-700">
                    {pendingAction?.tour.tourCode}
                  </span>
                </p>
              </div>
            </div>

            {/* Tour Info Preview Box */}
            {pendingAction?.tour && (
              <div className="min-w-0 p-3 bg-slate-50 rounded-xl border border-slate-200 flex items-center gap-3 text-left">
                <img
                  src={
                    pendingAction.tour.image ||
                    (pendingAction.tour.images &&
                      pendingAction.tour.images[0]) ||
                    "https://images.unsplash.com/photo-1506744038136-46273834b3fb?w=800"
                  }
                  alt={pendingAction.tour.name}
                  className="w-12 h-12 rounded-lg object-cover border border-slate-200 shrink-0"
                />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-900 truncate">
                    {pendingAction.tour.name}
                  </p>
                  <p className="text-[11px] text-slate-500 break-words">
                    {pendingAction.tour.destination} ·{" "}
                    {pendingAction.tour.duration}
                  </p>
                  <p className="text-xs font-extrabold text-[#075985]">
                    {pendingAction.tour.price.toLocaleString("vi-VN")}đ
                  </p>
                </div>
              </div>
            )}

            <AlertDialogDescription className="text-xs text-slate-600 leading-relaxed text-left">
              {pendingAction?.type === "delete" && (
                <span className="text-rose-700 font-medium">
                  Cảnh báo: Hành động này không thể hoàn tác! Toàn bộ thông tin
                  lịch trình, bảng giá độ tuổi và hình ảnh của tour này sẽ bị
                  xóa khỏi hệ thống.
                </span>
              )}
              {pendingAction?.type === "hide" && (
                <span>
                  Tour này sẽ được chuyển về trạng thái Chưa đăng và ẩn khỏi sàn
                  TripOps. Khách du lịch sẽ không tìm thấy hoặc gửi yêu cầu đặt
                  tour này cho đến khi bạn đăng lại.
                </span>
              )}
              {pendingAction?.type === "publish" && (
                <span>
                  Tour này sẽ được chuyển sang trạng thái Đang đăng công khai
                  trên sàn TripOps để khách hàng có thể tìm kiếm và đặt tour ngay.
                </span>
              )}
              {pendingAction?.type === "duplicate" && (
                <span>
                  Hệ thống sẽ sao chép toàn bộ thông tin lịch trình và bảng giá
                  của tour này sang một bản ghi mới với mã tour mới để bạn chỉnh
                  sửa nhanh.
                </span>
              )}
            </AlertDialogDescription>
          </AlertDialogHeader>

          <AlertDialogFooter className="min-w-0 flex flex-wrap items-center justify-end gap-2.5 pt-3 border-t border-slate-100">
            <AlertDialogCancel
              onClick={() => setPendingAction(null)}
              className="border-slate-300 text-slate-700 hover:bg-slate-100 text-xs px-4 h-9"
            >
              Hủy bỏ
            </AlertDialogCancel>

            <AlertDialogAction
              onClick={handleExecuteConfirmedAction}
              className={`text-xs font-bold text-white px-4 h-9 transition-colors ${pendingAction?.type === "delete"
                ? "bg-rose-600 hover:bg-rose-700"
                : pendingAction?.type === "hide"
                  ? "bg-amber-600 hover:bg-amber-700"
                  : pendingAction?.type === "publish"
                    ? "bg-emerald-600 hover:bg-emerald-700"
                    : "bg-[#075985] hover:bg-[#F97316]"
                }`}
            >
              {pendingAction?.type === "delete" && "Xóa vĩnh viễn"}
              {pendingAction?.type === "hide" && "Tạm dừng bán"}
              {pendingAction?.type === "publish" &&
                (pendingAction.tour.status === "draft"
                  ? "Đăng bán ngay"
                  : "Mở bán lại")}
              {pendingAction?.type === "duplicate" && "Tạo bản sao"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
// =========================================================================
// COMPREHENSIVE TOUR FORM STANDALONE PAGE (CHUYỂN THÀNH TRANG RIÊNG BIỆT)
// =========================================================================

export interface TourFormPageProps {
  tour?: Tour | null;
  company?: TourCompany;
  onBack?: () => void | Promise<unknown>;
  onSubmit?: (data: Partial<Tour>) => void | Promise<unknown>;
  customRequest?: CustomTourRequest | null;
  isCustomTour?: boolean;
  companyId?: string;
  companyName?: string;
  companyLogo?: string;
  onSave?: (data: Partial<Tour>) => void | Promise<unknown>;
  onCancel?: () => void | Promise<unknown>;
  isCustomDesign?: boolean;
  customRequestData?: any;
  initialTour?: Tour;
  ownershipCollaboration?: boolean;
  onManageCoHosts?: () => void;
  designVersions?: number[];
  onDesignVersionChange?: (version: number) => Promise<void>;
  /** Cho phép hiển thị nút "Lưu với phiên bản mới" kể cả khi tour chưa gắn bản ghi Tours (ví dụ Yêu cầu mở). */
  allowNewVersion?: boolean;
  customerMode?: boolean;
  customerContent?: import("react").ReactNode;
  customerSubmitLabel?: string;
  /** Tab mở sẵn (ví dụ yêu cầu mở: vào thẳng tab Lộ trình để chỉnh giờ, thêm khách sạn, nhà hàng). */
  initialTab?: "general" | "itinerary" | "pricing" | "regulations" | "preview";
}

type TabType = "general" | "itinerary" | "pricing" | "regulations" | "preview";

function formatVND(n: number) {
  return n.toLocaleString("vi-VN") + "đ";
}

export function TourFormPage(props: TourFormPageProps) {
  const ownershipCollaboration = props.ownershipCollaboration ?? Boolean((props.tour ?? props.initialTour)?.is_request && (props.tour ?? props.initialTour)?.agencyPricing);
  let tour = props.tour ?? props.initialTour ?? null;
  const company: TourCompany = props.company || {
    id: props.companyId || "company-1",
    name: props.companyName || "Công ty Lữ hành",
    logo:
      props.companyLogo ||
      "https://images.unsplash.com/photo-1599305445671-ac291c95aaa9?w=100",
    email: "contact@agency.vn",
    phone: "1900 1234",
    address: "Việt Nam",
    status: "approved",
    rating: 5,
    totalTours: 10,
    taxCode: "",
    adminId: "",
    createdAt: "",
  };
  if (ownershipCollaboration && tour?.agencyPricing) {
    const own = tour.agencyPricing.find(p => p.agencyId === company.id)?.tiers || [];
    const leadId = tour.coHosts?.find(h => h.role === "lead")?.companyId || tour.companyId;
    const frames = tour.agencyPricing.find(p => p.agencyId === leadId)?.tiers || [];
    const rows = frames.map((t, i) => ({
      tierKey: t.key || `tier-${i}`, ageGroup: (t.maxAge ?? 150) >= 100 ? "adult" : (t.maxAge ?? 150) <= 4 ? "child_under_2" : `tier-${i}`,
      ageGroupLabel: t.name, minAge: t.minAge ?? undefined, maxAge: t.maxAge ?? undefined,
      price: own.find(p => (p.key && p.key === t.key) || (!p.key && p.minAge === t.minAge && p.maxAge === t.maxAge))?.pricePerGuest || 0
    }));
    tour = { ...tour, priceTable: rows, price: rows.find(t => t.ageGroup === "adult")?.price || 0 };
  }
  const onBack = props.onBack ?? props.onCancel ?? (() => { });
  const onSubmit = props.onSubmit ?? props.onSave ?? (() => { });
  const customRequest =
    props.customRequest ??
    (props.customRequestData ? (props.customRequestData as any) : null);
  const customDestination = customRequest?.destination || customRequest?.destinations || "";
  const customCustomer = customRequest?.customerName || customRequest?.contactName || "Khách hàng";
  const customGuests = Number(customRequest?.numberOfGuests || customRequest?.numberOfPeople) || 2;
  const customDays = customRequest?.numberOfDays || (customRequest?.departureDate && customRequest?.returnDate
    ? Math.max(1, Math.round((Date.parse(customRequest.returnDate) - Date.parse(customRequest.departureDate)) / 86400000) + 1)
    : 3);
  const customSpecialRequests = customRequest?.specialRequests || customRequest?.additionalInfo;
  const mockServices = useServiceCatalogue();
  const [planGuestCount, setPlanGuestCount] = useState(tour?.planGuestCount || customGuests);
  const [saving, setSaving] = useState(false);
  const [saveError, setSaveError] = useState("");
  const [saveIssues, setSaveIssues] = useState<TourFormIssue[]>([]);
  const isCustomTour = props.isCustomTour ?? props.isCustomDesign ?? false;
  const isCustom =
    props.customerMode || isCustomTour || !!customRequest || tour?.tourType === "custom_request";
  const [switchingVersion, setSwitchingVersion] = useState(false);
  const [activeTab, setActiveTab] = useState<TabType>(props.initialTab ?? (props.customerMode ? "itinerary" : "general"));
  const fileInputRef = useRef<HTMLInputElement | null>(null);

  // Tab 1: General Info
  // Tour thường: để trống thì máy chủ tự tạo mã theo điểm đến + thời lượng (VD: DL4N3D).
  const [tourCode, setTourCode] = useState(
    tour?.tourCode ??
    (isCustom ? `TC-${Date.now().toString().slice(-4)}` : ""),
  );
  const [name, setName] = useState(
    tour?.name ??
    (customRequest
      ? `Tour riêng: ${customDestination} - Khách đoàn ${customCustomer}`
      : ""),
  );
  const [destination, setDestination] = useState(
    tour?.destination ?? customDestination,
  );
  const [provinceCodes, setProvinceCodes] = useState<string[]>(() =>
    tour?.provinceCodes && tour.provinceCodes.length > 0
      ? [...tour.provinceCodes]
      : [],
  );
  const [travelStyle, setTravelStyle] = useState<string>(tour?.travelStyle ?? "");
  const [provinceSearchQuery, setProvinceSearchQuery] = useState("");
  const [showProvinceDropdown, setShowProvinceDropdown] = useState(false);
  const [provinceFieldError, setProvinceFieldError] = useState("");
  const suggestedProvinces = suggestProvincesFromDestinationText(
    destination,
    provinceCodes,
  );
  const toggleProvinceCode = (code: string) => {
    setProvinceFieldError("");
    setProvinceCodes((prev) =>
      prev.includes(code) ? prev.filter((c) => c !== code) : [...prev, code],
    );
  };
  const [duration, setDuration] = useState(
    tour?.duration ??
    (customRequest
      ? `${customDays} ngày ${Math.max(0, customDays - 1)} đêm`
      : "3 ngày 2 đêm"),
  );
  const [numberOfDays, setNumberOfDays] = useState(
    tour?.numberOfDays ?? customDays,
  );
  const [numberOfNights, setNumberOfNights] = useState(
    tour?.numberOfNights ??
    (customRequest ? Math.max(0, customDays - 1) : 2),
  );
  useEffect(() => {
    setDuration(`${numberOfDays} ngày ${numberOfNights} đêm`);
  }, [numberOfDays, numberOfNights]);
  const [price, setPrice] = useState(
    tour?.price ??
    (customRequest?.budgetPerPerson || customRequest?.estimatedBudget
      ? Math.round(Number(customRequest.budgetPerPerson) ||
        Number(customRequest.estimatedBudget) / customGuests)
      : 0),
  );

  // Photos & Thumbnail
  const initialImages: string[] =
    tour?.images && tour.images.length > 0
      ? tour.images
      : tour?.image
        ? [tour.image]
        : [];
  const [images, setImages] = useState<string[]>(initialImages);
  const [imageOwners, setImageOwners] = useState<Record<string, { id?: string | null; agencyId?: string | null }>>(() => {
    const defaultOwner = customRequest?.targetCompanyId || tour?.companyId || company.id;
    const map: Record<string, { id?: string | null; agencyId?: string | null }> = {};
    if (tour?.ownedImages?.length) {
      tour.ownedImages.forEach((item, i) => {
        if (item.url) map[item.url] = { id: item.id || `img-${i}`, agencyId: item.agencyId || defaultOwner };
      });
    } else {
      initialImages.forEach((url, i) => {
        map[url] = { id: `img-${i}`, agencyId: defaultOwner };
      });
    }
    return map;
  });
  const [stagedImages] = useState(() => new DeferredImageUploads());
  useEffect(() => () => stagedImages.dispose(), [stagedImages]);
  useEffect(() => { stagedImages.retain(images); }, [images, stagedImages]);
  const [timelineOrders, setTimelineOrders] = useState<Record<string, string[]>>({});
  const [thumbnailIndex, setThumbnailIndex] = useState<number>(0);

  // Operation period & Departure location
  const [operationPeriod, setOperationPeriod] = useState(
    tour?.operationPeriod ?? "Khởi hành theo thỏa thuận với khách",
  );
  const [departureLocation, setDepartureLocation] = useState(
    tour?.departureLocation ?? tour?.departureCity ?? "TP. Hồ Chí Minh",
  );
  // Tour tối thiểu 1 khách; tour thiết kế theo yêu cầu thì lấy số khách của yêu cầu.
  const [minGuests, setMinGuests] = useState(
    tour?.minGuests || (customRequest ? customGuests : 1),
  );
  const [maxGuests, setMaxGuests] = useState(
    tour?.maxGuests ?? (customRequest ? customGuests : 20),
  );
  const [description, setDescription] = useState(
    tour?.description ??
    (customSpecialRequests
      ? `Tour thiết kế riêng theo yêu cầu của ${customCustomer}.\nYêu cầu đặc biệt: ${customSpecialRequests}`
      : ""),
  );
  // Co-Hosting Alliance & Segment Quotation States (Hỗ trợ liên minh đa công ty)
  const [coHostsList, setCoHostsList] = useState<TourCoHost[]>(() =>
    structuredClone(normalizeDesignHosts(tour?.coHosts?.length ? tour.coHosts : customRequest?.coHosts,
      customRequest?.targetCompanyId || tour?.companyId || company.id)));
  const isCoHostedTour = hasDesignPartners(coHostsList);
  const leadHost =
    coHostsList.find((ch) => ch.role === "lead") ||
    (coHostsList.length > 0 ? coHostsList[0] : undefined);
  const partnerHosts = coHostsList.filter((ch) => ch.role === "partner");
  const myHost = coHostsList.find((ch) => ch.companyId === company.id);
  const otherHosts = coHostsList.filter((ch) => ch.companyId !== company.id);
  const isLeadCompany =
    !isCoHostedTour || !leadHost || leadHost.companyId === company.id;
  const isGeneralLocked = isCoHostedTour && !isLeadCompany;

  const defaultTextOwnerId = customRequest?.targetCompanyId || tour?.companyId || company.id;
  const [highlightItems, setHighlightItems] = useState<OwnedTextItem[]>(() =>
    initOwnedText(
      tour?.ownedHighlights,
      tour?.highlights,
      isLeadCompany
        ? [
            "Tham quan danh lam thắng cảnh đặc sắc nhất điểm đến",
            "Thưởng thức các bữa ăn đặc sản địa phương phong phú",
            "Nghỉ dưỡng tại hệ thống khách sạn/resort tiêu chuẩn cao",
          ]
        : [],
      "hl",
      defaultTextOwnerId,
    ),
  );
  const highlights = highlightItems.map((h) => h.text);
  const [newHighlight, setNewHighlight] = useState("");
  const renderOwnerLogo = (ownerId?: string, ownerName?: string) => {
    const matchedHost = ownerId
      ? coHostsList.find((c) => c.companyId === ownerId)
      : ownerName
        ? coHostsList.find((c) => c.companyName === ownerName)
        : undefined;
    const name =
      ownerName ||
      matchedHost?.companyName ||
      (ownerId === company.id || !ownerId ? company.name : "Đối tác");
    const clean = name.replace(/^\[[^\]]+\]\s*/g, "").trim();
    const words = clean.split(/\s+/).filter(Boolean);
    const initials = words.length >= 2
      ? (words[words.length - 2][0] + words[words.length - 1][0]).toLocaleUpperCase("vi")
      : clean.slice(0, 2).toLocaleUpperCase("vi") || "AG";
    const logo =
      (ownerId === company.id || (!ownerId && name === company.name) ? company.logo : undefined) ||
      matchedHost?.companyLogo;
    return logo ? (
      <img
        src={logo}
        alt={name}
        title={name}
        className="w-4 h-4 rounded-full object-cover border border-slate-200 inline-block shrink-0"
      />
    ) : (
      <span
        title={name}
        className="w-4 h-4 rounded-full bg-sky-100 text-sky-800 border border-sky-200 text-[8px] font-bold inline-flex items-center justify-center shrink-0"
      >
        {initials}
      </span>
    );
  };

  // State modal mời thêm đối tác lữ hành liên minh vào tour
  const [showAddCoHostModal, setShowAddCoHostModal] = useState(false);
  const [showCustomerRequestModal, setShowCustomerRequestModal] = useState(false);
  const [newPartnerCompanyId, setNewPartnerCompanyId] = useState("");
  const [newPartnerSegment, setNewPartnerSegment] = useState("");
  const [newPartnerBudget, setNewPartnerBudget] = useState(2000000);
  const [newPartnerNotes, setNewPartnerNotes] = useState("");

  const [myQuoteAdult, setMyQuoteAdult] = useState<number>(() => {
    if (myHost?.quoteAdult && myHost.quoteAdult > 0) return myHost.quoteAdult;
    if (myHost?.quotePerGuest && myHost.quotePerGuest > 0)
      return myHost.quotePerGuest;
    if (myHost?.role === "partner") {
      return myHost?.estimatedBudgetPerGuest || 2200000;
    }
    return 2100000;
  });
  const [myQuoteChild, setMyQuoteChild] = useState<number>(() => {
    if (myHost?.quoteChild !== undefined && myHost.quoteChild > 0)
      return myHost.quoteChild;
    return Math.round(myQuoteAdult * 0.7);
  });
  const [myQuoteInfant, setMyQuoteInfant] = useState<number>(() => {
    if (myHost?.quoteInfant !== undefined) return myHost.quoteInfant;
    return 0;
  });

  // Custom quotes for dynamic age groups added by the Lead company
  const [myCustomQuotes, setMyCustomQuotes] = useState<Record<string, number>>(
    {},
  );

  const getMyQuoteForRow = (row: TourPriceRow): number => {
    if (
      row.ageGroup === "adult" ||
      row.ageGroupLabel.toLowerCase().includes("người lớn")
    ) {
      return myQuoteAdult;
    }
    if (
      row.ageGroup === "child_2_11" ||
      row.ageGroupLabel.toLowerCase().includes("trẻ em")
    ) {
      return myQuoteChild;
    }
    if (
      row.ageGroup === "child_under_2" ||
      row.ageGroupLabel.toLowerCase().includes("em bé")
    ) {
      return myQuoteInfant;
    }
    return myCustomQuotes[row.ageGroup] ?? Math.round(myQuoteAdult * 0.85);
  };

  const setMyQuoteForRow = (row: TourPriceRow, val: number) => {
    if (
      row.ageGroup === "adult" ||
      row.ageGroupLabel.toLowerCase().includes("người lớn")
    ) {
      setMyQuoteAdult(val);
    } else if (
      row.ageGroup === "child_2_11" ||
      row.ageGroupLabel.toLowerCase().includes("trẻ em")
    ) {
      setMyQuoteChild(val);
    } else if (
      row.ageGroup === "child_under_2" ||
      row.ageGroupLabel.toLowerCase().includes("em bé")
    ) {
      setMyQuoteInfant(val);
    } else {
      setMyCustomQuotes((prev) => ({ ...prev, [row.ageGroup]: val }));
    }
  };

  const getPartnerQuoteForRow = (ch: TourCoHost, row: TourPriceRow): number => {
    const isMe = ch.companyId === company.id;
    if (isMe) return getMyQuoteForRow(row);

    const baseAdult =
      ch.quoteAdult ?? ch.quotePerGuest ?? ch.estimatedBudgetPerGuest ?? 0;
    if (
      row.ageGroup === "adult" ||
      row.ageGroupLabel.toLowerCase().includes("người lớn")
    ) {
      return baseAdult;
    }
    if (
      row.ageGroup === "child_2_11" ||
      row.ageGroupLabel.toLowerCase().includes("trẻ em")
    ) {
      return ch.quoteChild ?? Math.round(baseAdult * 0.7);
    }
    if (
      row.ageGroup === "child_under_2" ||
      row.ageGroupLabel.toLowerCase().includes("em bé")
    ) {
      return ch.quoteInfant ?? 0;
    }
    return Math.round(baseAdult * 0.85);
  };

  const getTotalQuoteForRow = (row: TourPriceRow): number => {
    if (!isCoHostedTour || coHostsList.length === 0) return row.price;
    return coHostsList.reduce(
      (sum, ch) => sum + getPartnerQuoteForRow(ch, row),
      0,
    );
  };

  const myQuotePerGuest = myQuoteAdult;
  const setMyQuotePerGuest = setMyQuoteAdult;

  const [myQuoteStatus, setMyQuoteStatus] = useState<"draft" | "submitted">(
    myHost?.quoteStatus || "draft",
  );
  const [myQuoteNote, setMyQuoteNote] = useState<string>(
    myHost?.quoteNote ||
    (myHost?.role === "lead"
      ? "Đã bao gồm xe đưa đón đoàn, phòng khách sạn chặng đầu, ăn uống và vé tham quan."
      : "Đã bao gồm khách sạn địa phương, ẩm thực đặc sản chặng sau, xe trung chuyển và HDV bản địa."),
  );

  // Financial calculations for co-hosted tours supporting N companies & 3 age tiers
  const totalNetAdult =
    isCoHostedTour && coHostsList.length > 0
      ? coHostsList.reduce((sum, ch) => {
        const q =
          ch.companyId === company.id
            ? myQuoteAdult
            : (ch.quoteAdult ??
              ch.quotePerGuest ??
              ch.estimatedBudgetPerGuest ??
              0);
        return sum + q;
      }, 0)
      : price;

  const totalNetChild =
    isCoHostedTour && coHostsList.length > 0
      ? coHostsList.reduce((sum, ch) => {
        const q =
          ch.companyId === company.id
            ? myQuoteChild
            : (ch.quoteChild ??
              Math.round(
                (ch.quoteAdult ??
                  ch.quotePerGuest ??
                  ch.estimatedBudgetPerGuest ??
                  0) * 0.7,
              ));
        return sum + q;
      }, 0)
      : Math.round(price * 0.7);

  const totalNetInfant =
    isCoHostedTour && coHostsList.length > 0
      ? coHostsList.reduce((sum, ch) => {
        const q =
          ch.companyId === company.id ? myQuoteInfant : (ch.quoteInfant ?? 0);
        return sum + q;
      }, 0)
      : 0;

  const totalNetCost = totalNetAdult;
  const platformFeeRate = tour?.platformFeeRate ?? 0; // 0% (tạm thời không thu phí sàn)
  const calculatedPlatformFee = 0;
  const calculatedFinalPrice =
    isCoHostedTour && totalNetCost > 0 ? totalNetCost : price;

  // Thêm một công ty đối tác vào liên minh
  const handleAddPartnerCoHost = (
    partnerId: string,
    segment: string,
    budget: number,
    note: string,
  ) => {
    const targetComp = mockTourCompanies.find((c) => c.id === partnerId);
    if (!targetComp) return;

    let baseList = [...coHostsList];
    if (!baseList.some((ch) => ch.role === "lead")) {
      baseList.unshift({
        id: `cohost-lead-${Date.now()}`,
        companyId: company.id,
        companyName: company.name,
        companyLogo: company.logo,
        companyPhone: company.phone,
        companyEmail: company.email,
        role: "lead",
        status: "accepted",
        assignedSegments: "Đón tiếp đoàn & Điều phối chung",
        quotePerGuest: myQuotePerGuest,
        quoteStatus: myQuoteStatus,
        quoteNote: myQuoteNote,
        quotedAt: new Date().toISOString(),
      });
    }

    const newPartner: TourCoHost = {
      id: `cohost-partner-${Date.now()}`,
      companyId: targetComp.id,
      companyName: targetComp.name,
      companyLogo: targetComp.logo,
      companyPhone: targetComp.phone,
      companyEmail: targetComp.email,
      role: "partner",
      status: "accepted",
      assignedSegments:
        segment.trim() || `Chặng phối hợp tại ${targetComp.name}`,
      estimatedBudgetPerGuest: Number(budget) || 1800000,
      quotePerGuest: Number(budget) || 1800000,
      quoteStatus: "submitted",
      quoteNote: note.trim() || "Phụ trách các dịch vụ chặng liên minh",
      notes: note.trim(),
      invitedAt: new Date().toISOString(),
      respondedAt: new Date().toISOString(),
    };

    const nextList = [...baseList, newPartner];
    const tot = nextList.reduce(
      (s, c) =>
        s +
        (c.companyId === company.id
          ? myQuotePerGuest
          : c.quotePerGuest || c.estimatedBudgetPerGuest || 0),
      0,
    );
    const updated = nextList.map((c) => {
      const q =
        c.companyId === company.id
          ? myQuotePerGuest
          : c.quotePerGuest || c.estimatedBudgetPerGuest || 0;
      return {
        ...c,
        revenueSharePercentage:
          tot > 0
            ? Math.round((q / tot) * 100)
            : Math.round(100 / nextList.length),
      };
    });
    setCoHostsList(updated);
    setShowAddCoHostModal(false);
    setNewPartnerCompanyId("");
    setNewPartnerSegment("");
    setNewPartnerNotes("");
  };

  const handleRemovePartnerCoHost = (coHostId: string) => {
    if (customRequest || tour?.is_request) {
      if (props.onManageCoHosts) props.onManageCoHosts();
      else window.location.hash = "#/agency/custom-requests";
      return;
    }
    const filtered = coHostsList.filter((ch) => ch.id !== coHostId);
    const tot = filtered.reduce(
      (s, c) =>
        s +
        (c.companyId === company.id
          ? myQuotePerGuest
          : c.quotePerGuest || c.estimatedBudgetPerGuest || 0),
      0,
    );
    const updated = filtered.map((c) => {
      const q =
        c.companyId === company.id
          ? myQuotePerGuest
          : c.quotePerGuest || c.estimatedBudgetPerGuest || 0;
      return {
        ...c,
        revenueSharePercentage:
          tot > 0
            ? Math.round((q / tot) * 100)
            : Math.round(100 / (filtered.length || 1)),
      };
    });
    setCoHostsList(updated);
  };

  // Tab 2 - Section 1: Danh sách Khách sạn lưu trú & Cấu hình Đổi hạng khách sạn
  const [hotels, setHotels] = useState<TourHotel[]>(() => {
    if (tour?.hotels && tour.hotels.length > 0) {
      return JSON.parse(JSON.stringify(tour.hotels));
    }
    if (!tour) return [{
      id: "hotel-1", name: "", destination: destination || "",
      nights: Math.max(1, numberOfNights), stars: 4, pricePerNight: 0,
      address: "", description: "", alternativeHotels: [],
      createdByCompanyId: company.id, createdByCompanyName: company.name
    }];
    const found = tour?.itinerary?.find((d) => d.hotel)?.hotel;
    return found ? [{
      ...found, id: "hotel-1", destination: tour.destination || "",
      nights: tour.numberOfNights || 1, stars: found.stars || 0,
      pricePerNight: found.pricePerNight || 0, description: found.description || "",
      address: found.address || "", alternativeHotels: []
    }] : [];
  });
  const [expandedHotelId, setExpandedHotelId] = useState<string | null>(
    tour?.hotels?.[0]?.id || "hotel-1",
  );
  const [viewingServiceModal, setViewingServiceModal] =
    useState<Service | null>(null);
  const [selectedHotelKeys, setSelectedHotelKeys] = useState<string[]>([]);
  const [showCustomHotelForm, setShowCustomHotelForm] = useState(false);
  const [savedHotels, setSavedHotels] = useState<AgencySupplier[]>([]);
  const [savedRestaurants, setSavedRestaurants] = useState<AgencySupplier[]>([]);
  const [saveHotelToDirectory, setSaveHotelToDirectory] = useState(false);
  const [saveMealToDirectory, setSaveMealToDirectory] = useState(false);
  const [selectedHotelSupplierId, setSelectedHotelSupplierId] = useState<number | undefined>();
  const [selectedMealSupplierIds, setSelectedMealSupplierIds] = useState<Record<string, number>>({});
  useEffect(() => {
    if (props.customerMode) return;
    let controller: AbortController;
    const refreshDirectory = () => {
      controller?.abort();
      const request = new AbortController();
      controller = request;
      Promise.all([agencySuppliers("HOTEL", "", request.signal), agencySuppliers("RESTAURANT", "", request.signal)])
        .then(([hotels, restaurants]) => {
          if (!request.signal.aborted) { setSavedHotels(hotels); setSavedRestaurants(restaurants); }
        })
        .catch((error: unknown) => {
          if (!request.signal.aborted) setSaveError(error instanceof Error ? error.message : "Không thể tải danh bạ nhà cung cấp.");
        });
    };
    refreshDirectory();
    window.addEventListener("focus", refreshDirectory);
    return () => { controller?.abort(); window.removeEventListener("focus", refreshDirectory); };
  }, [props.customerMode]);
  const [customHotelInputs, setCustomHotelInputs] = useState({
    name: "",
    stars: 4,
    address: "",
    price: props.customerMode ? 0 : 1200000,
    contactPhone: "",
    conditions: "",
  });

  // Hiệu ứng nháy sáng (flash animation) cho thẻ dịch vụ vừa được thêm vào
  const [recentlyAddedCardKey, setRecentlyAddedCardKey] = useState<string | null>(null);
  const flashTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const triggerCardFlash = (cardKey: string) => {
    if (flashTimerRef.current) {
      clearTimeout(flashTimerRef.current);
    }
    setRecentlyAddedCardKey(null);
    setTimeout(() => {
      setRecentlyAddedCardKey(cardKey);
      flashTimerRef.current = setTimeout(() => {
        setRecentlyAddedCardKey((prev) => (prev === cardKey ? null : prev));
      }, 2000);
    }, 10);
  };

  const isDirectoryOrCustomItem = (item: any): boolean =>
    Boolean(
      item?.isCustom ||
      item?.supplierSource === "AGENCY_SUPPLIER" ||
      item?.agencySupplierId ||
      item?.providerName === "Nhà cung cấp của agency" ||
      item?.serviceId?.startsWith("custom-") ||
      item?.serviceId?.startsWith("agency-supplier-") ||
      item?.id?.startsWith("custom-") ||
      item?.id?.startsWith("agency-supplier-"),
    );

  const removeVietnameseTones = (str: string) => {
    return str
      .normalize("NFD")
      .replace(/[\u0300-\u036f]/g, "")
      .replace(/đ/g, "d")
      .replace(/Đ/g, "D")
      .toLowerCase()
      .replace(/[^a-z0-9]/g, "");
  };

  // Helper tính giá tham khảo / đêm / người theo công thức: ((min + max) / 2) / 2
  const getHotelRefPricePerPerson = (
    servObj: any,
    fallbackPrice: number = 1500000,
  ): number => {
    let minP = servObj?.priceFrom;
    let maxP = servObj?.priceTo;

    if (!minP || !maxP) {
      const base = servObj?.price || fallbackPrice;
      minP = Math.round((base * 0.8) / 10000) * 10000;
      maxP = Math.round((base * 1.2) / 10000) * 10000;
    }

    const avgRoom = (minP + maxP) / 2;
    // Chia 2 cái nữa: ra giá tham khảo / đêm / người (mỗi phòng 2 người)
    return Math.round(avgRoom / 2);
  };

  // Helper tìm hoặc tạo đối tượng Service để hiển thị bài viết & bản đồ
  const getServiceForCard = (
    name: string,
    serviceId?: string,
    image?: string,
    stars?: number,
    address?: string,
    isCustom?: boolean,
    priceOverride?: number,
  ): Service => {
    if (!isCustom) {
      if (serviceId) {
        const found = mockServices.find((s) => s.id === serviceId);
        if (found) return found;
      }
      const cleanSearch = removeVietnameseTones(name || "");
      const foundByName = mockServices.find((s) => {
        if (s.category !== "hotel") return false;
        const cleanS = removeVietnameseTones(s.name);
        return (
          cleanS === cleanSearch ||
          cleanS.includes(cleanSearch) ||
          cleanSearch.includes(cleanS)
        );
      });
      if (foundByName) return foundByName;
    }

    const basePrice =
      priceOverride && priceOverride > 0
        ? priceOverride
        : stars === 5
          ? 2800000
          : stars === 4
            ? 1500000
            : 1000000;
    const pFrom = isCustom
      ? basePrice
      : Math.round((basePrice * 0.8) / 10000) * 10000;
    const pTo = isCustom
      ? basePrice
      : Math.round((basePrice * 1.2) / 10000) * 10000;

    return {
      id: serviceId || `serv-${Date.now()}`,
      providerId: isCustom ? "external-provider" : "provider-1",
      providerName: isCustom
        ? "Nhà cung cấp của agency"
        : "Tổ hợp Dịch vụ Du lịch Đối tác",
      name: name || "Khách sạn nghỉ dưỡng",
      category: "hotel",
      subCategory: "Khách sạn & Resort",
      totalRooms: 45,
      description: `Khách sạn nghỉ dưỡng tiêu chuẩn ${stars || 4} sao tại ${address || "khu vực trung tâm"}. Đầy đủ tiện nghi cao cấp, buffet sáng hàng ngày và hỗ trợ dịch vụ phòng 24/7.`,
      price: basePrice,
      priceFrom: pFrom,
      priceTo: pTo,
      pricePerPerson: isCustom ? basePrice : Math.round((pFrom + pTo) / 4),
      location: address || "Đà Lạt, Lâm Đồng",
      image: isCustom
        ? ""
        : image ||
        "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800",
      images: isCustom
        ? []
        : [
          image ||
          "https://images.unsplash.com/photo-1566073771259-6a8506099945?w=800",
          "https://images.unsplash.com/photo-1582719478250-c89cae4dc85b?w=800",
        ],
      thumbnailIndex: 0,
      rating: 4.8,
      status: "approved",
      createdAt: "2026-01-15",
      stars: stars || 4,
      amenities: [
        "Wifi miễn phí",
        "Điều hòa",
        "Buffet sáng",
        "Phòng tắm riêng",
        "Bể bơi",
      ],
    };
  };

  // Thêm khách sạn từ kho đối tác nền tảng hoặc danh bạ vào tour
  const handleAddHotelFromService = (hotelId: string, serv: Service) => {
    const targetHotel = hotels.find((h) => h.id === hotelId);
    if (targetHotel) {
      const standardValid =
        targetHotel.supplierSource === "AGENCY_SUPPLIER" || targetHotel.isCustom
          ? !targetHotel.serviceId &&
          !!(targetHotel.supplier?.address || targetHotel.supplier?.area) &&
          Number(targetHotel.supplier?.referencePrice) > 0
          : !!targetHotel.serviceId && /^\d+$/.test(targetHotel.serviceId);
      const isStandardMatching =
        (targetHotel.serviceId && targetHotel.serviceId === serv.id) ||
        (targetHotel.agencySupplierId &&
          targetHotel.agencySupplierId === (serv as any).agencySupplierId);
      const isAltMatching = (targetHotel.alternativeHotels || []).some(
        (alt) =>
          (alt.serviceId && alt.serviceId === serv.id) ||
          (alt.agencySupplierId &&
            alt.agencySupplierId === (serv as any).agencySupplierId),
      );
      if ((isStandardMatching && standardValid) || isAltMatching) {
        toast.warning(
          `Khách sạn "${serv.name}" đã có trong danh sách lựa chọn của tour!`,
        );
        return;
      }
    }

    const newAltId = `alt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    let addedCardKey = `hotel-${hotelId}-${newAltId}`;

    setHotels((prev) =>
      prev.map((h) => {
        if (h.id === hotelId) {
          const standardValid =
            h.supplierSource === "AGENCY_SUPPLIER" || h.isCustom
              ? !h.serviceId &&
              !!(h.supplier?.address || h.supplier?.area) &&
              Number(h.supplier?.referencePrice) > 0
              : !!h.serviceId && /^\d+$/.test(h.serviceId);

          const isCustomServ = isDirectoryOrCustomItem(serv);
          const isStandardEmpty =
            !h.name || h.name === "Khách sạn / Resort mới" || !standardValid;

          if (isStandardEmpty) {
            addedCardKey = `hotel-${hotelId}-standard`;
            return {
              ...h,
              name: serv.name,
              stars: serv.stars || 4,
              address: serv.location || "",
              description: serv.description || serv.location || "",
              pricePerNight: serv.pricePerPerson || serv.price || 1500000,
              image: isCustomServ ? "" : serv.image,
              serviceId: isCustomServ ? undefined : serv.id,
              supplierSource: isCustomServ
                ? "AGENCY_SUPPLIER"
                : "PLATFORM_PARTNER",
              agencySupplierId: (serv as any).agencySupplierId,
              supplier:
                (serv as any).supplier ||
                (isCustomServ
                  ? {
                    address: serv.location,
                    referencePrice: serv.price,
                    conditions: serv.description,
                  }
                  : undefined),
              destination: h.destination || serv.province || destination,
              isCustom: isCustomServ,
              providerName: serv.providerName,
            };
          }

          const servPrice = serv.pricePerPerson || serv.price || 1500000;
          const newAlt: TourAlternativeHotel = {
            id: newAltId,
            name: serv.name,
            stars: serv.stars || 4,
            address: serv.location || "",
            description: serv.description || "",
            priceDifference: 0,
            pricePerNight: servPrice,
            image: isCustomServ ? "" : serv.image,
            serviceId: isCustomServ ? undefined : serv.id,
            supplierSource: isCustomServ
              ? "AGENCY_SUPPLIER"
              : "PLATFORM_PARTNER",
            agencySupplierId: (serv as any).agencySupplierId,
            supplier:
              (serv as any).supplier ||
              (isCustomServ
                ? {
                  address: serv.location,
                  referencePrice: serv.price,
                  conditions: serv.description,
                }
                : undefined),
            providerName: serv.providerName,
            isCustom: isCustomServ,
          };

          return {
            ...h,
            alternativeHotels: [...(h.alternativeHotels || []), newAlt],
          };
        }
        return h;
      }),
    );

    triggerCardFlash(addedCardKey);
  };

  // Đổi khách sạn thay thế làm khách sạn tiêu chuẩn (Mặc định)
  const handleSetDefaultHotel = (hotelId: string, targetAltIndex: number) => {
    setHotels((prev) =>
      prev.map((h) => {
        if (h.id === hotelId) {
          const alts = [...(h.alternativeHotels || [])];
          if (targetAltIndex < 0 || targetAltIndex >= alts.length) return h;
          const chosenAlt = alts[targetAltIndex];
          const oldBasePrice =
            h.pricePerNight ||
            Number(h.supplier?.referencePrice) ||
            1500000;
          const newBasePrice =
            chosenAlt.pricePerNight ||
            (chosenAlt as any).price ||
            Number(chosenAlt.supplier?.referencePrice) ||
            oldBasePrice;

          const oldStandardAsAlt: TourAlternativeHotel = {
            id: `alt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: h.name,
            stars: h.stars || 4,
            address: h.address || "",
            description: h.description || "",
            image: h.image,
            serviceId: h.serviceId,
            supplierSource: h.supplierSource,
            agencySupplierId: h.agencySupplierId,
            supplier: h.supplier,
            pricePerNight: oldBasePrice,
            priceDifference: 0,
            providerName: h.providerName,
            isCustom: (h as any).isCustom,
          };

          alts.splice(targetAltIndex, 1, oldStandardAsAlt);

          return {
            ...h,
            name: chosenAlt.name,
            stars: chosenAlt.stars || 4,
            address: chosenAlt.address || "",
            description: chosenAlt.description || "",
            image: chosenAlt.image,
            serviceId: chosenAlt.serviceId,
            supplierSource: chosenAlt.supplierSource,
            agencySupplierId: chosenAlt.agencySupplierId,
            supplier: chosenAlt.supplier,
            pricePerNight: newBasePrice,
            providerName: chosenAlt.providerName,
            isCustom: chosenAlt.isCustom,
            alternativeHotels: alts,
          };
        }
        return h;
      }),
    );
  };

  // Xóa 1 thẻ khách sạn đơn lẻ
  const handleRemoveSingleCard = (hotelId: string, cardKey: string) => {
    setHotels((prev) =>
      prev.map((h) => {
        if (h.id === hotelId) {
          if (cardKey === "standard") {
            const alts = h.alternativeHotels || [];
            if (alts.length > 0) {
              const first = alts[0];
              return {
                ...h,
                name: first.name,
                stars: first.stars || 4,
                address: first.address || "",
                description: first.description || "",
                image: first.image,
                serviceId: first.serviceId,
                supplierSource: first.supplierSource, agencySupplierId: first.agencySupplierId, supplier: first.supplier,
                isCustom: first.isCustom,
                providerName: first.providerName,
                alternativeHotels: alts.slice(1),
              };
            } else {
              return {
                ...h,
                name: "",
                stars: 4,
                address: "",
                description: "",
                image: undefined,
                serviceId: undefined,
                supplierSource: undefined, agencySupplierId: undefined, supplier: undefined,
                isCustom: false,
                providerName: undefined,
              };
            }
          } else {
            return {
              ...h,
              alternativeHotels: (h.alternativeHotels || []).filter(
                (alt) => alt.id !== cardKey,
              ),
            };
          }
        }
        return h;
      }),
    );
    setSelectedHotelKeys((prev) => prev.filter((k) => k !== cardKey));
  };

  // Xóa nhiều thẻ khách sạn đã chọn cùng lúc (Bulk Delete)
  const handleBulkDeleteHotels = async (hotelId: string) => {
    if (selectedHotelKeys.length === 0) return;
    if (
      !(await confirmAction(
        `Bạn có chắc chắn muốn xóa ${selectedHotelKeys.length} khách sạn đã chọn không?`,
      ))
    )
      return;

    setHotels((prev) =>
      prev.map((h) => {
        if (h.id === hotelId) {
          let updatedH = { ...h };
          const shouldRemoveStandard = selectedHotelKeys.includes("standard");
          const altsToKeep = (h.alternativeHotels || []).filter(
            (alt) => !selectedHotelKeys.includes(alt.id),
          );

          if (shouldRemoveStandard) {
            if (altsToKeep.length > 0) {
              const firstAlt = altsToKeep[0];
              updatedH = {
                ...updatedH,
                name: firstAlt.name,
                stars: firstAlt.stars || 4,
                address: firstAlt.address || "",
                description: firstAlt.description || "",
                image: firstAlt.image,
                serviceId: firstAlt.serviceId,
                supplierSource: firstAlt.supplierSource, agencySupplierId: firstAlt.agencySupplierId, supplier: firstAlt.supplier,
                isCustom: firstAlt.isCustom,
                providerName: firstAlt.providerName,
                alternativeHotels: altsToKeep.slice(1),
              };
            } else {
              updatedH = {
                ...updatedH,
                name: "",
                stars: 4,
                address: "",
                description: "",
                image: undefined,
                serviceId: undefined,
                supplierSource: undefined, agencySupplierId: undefined, supplier: undefined,
                isCustom: false,
                providerName: undefined,
                alternativeHotels: [],
              };
            }
          } else {
            updatedH.alternativeHotels = altsToKeep;
          }
          return updatedH;
        }
        return h;
      }),
    );

    setSelectedHotelKeys([]);
  };

  // States & Helpers cho Bữa ăn (Meals) dạng Thẻ trực quan
  const [selectedMealKeys, setSelectedMealKeys] = useState<
    Record<string, string[]>
  >({});
  const [showCustomMealForm, setShowCustomMealForm] = useState<
    Record<string, boolean>
  >({});
  const [customMealInputs, setCustomMealInputs] = useState<
    Record<
      string,
      { restaurantName: string; description: string; price: number; address?: string; contactPhone?: string }
    >
  >({});

  // Helper tính giá tham khảo / người cho bữa ăn theo công thức: ((min + max) / 2) / 2
  const getMealRefPricePerPerson = (
    servObj: any,
    fallbackPrice: number = 150000,
  ): number => {
    let minP = servObj?.priceFrom;
    let maxP = servObj?.priceTo;

    if (!minP || !maxP) {
      const base = servObj?.pricePerPerson || servObj?.price || fallbackPrice;
      minP = Math.round((base * 0.8) / 10000) * 10000;
      maxP = Math.round((base * 1.2) / 10000) * 10000;
    }

    const avg = (minP + maxP) / 2;
    // Chia 2 cái nữa: ra giá tham khảo / người (tương tự như công thức khách sạn)
    return Math.round(avg);
  };

  const getServiceForMeal = (
    name?: string,
    desc?: string,
    serviceId?: string,
    image?: string,
    isCustom?: boolean,
    priceOverride?: number,
  ): Service => {
    if (!isCustom) {
      if (serviceId) {
        const found = mockServices.find((s) => s.id === serviceId);
        if (found) return found;
      }
      if (name) {
        const cleanSearch = removeVietnameseTones(name);
        const foundByName = mockServices.find((s) => {
          if (s.category !== "fnb") return false;
          const cleanS = removeVietnameseTones(s.name);
          return (
            cleanS === cleanSearch ||
            cleanS.includes(cleanSearch) ||
            cleanSearch.includes(cleanS)
          );
        });
        if (foundByName) return foundByName;
      }
    }

    const basePrice =
      priceOverride && priceOverride > 0 ? priceOverride : 160000;
    const pFrom = isCustom
      ? basePrice
      : Math.round((basePrice * 0.8) / 10000) * 10000;
    const pTo = isCustom
      ? basePrice
      : Math.round((basePrice * 1.2) / 10000) * 10000;

    return {
      id: serviceId || `fnb-${Date.now()}`,
      providerId: isCustom ? "external-provider" : "provider-1",
      providerName: isCustom
        ? "Nhà cung cấp của agency"
        : "Tổ hợp Dịch vụ Du lịch Đối tác",
      name: name || "Nhà hàng đặc sản",
      category: "fnb",
      subCategory: "Nhà hàng & Ẩm thực",
      description:
        desc ||
        "Thực đơn món ngon đặc sản địa phương phong phú và hấp dẫn theo tiêu chuẩn tour.",
      price: basePrice,
      priceFrom: pFrom,
      priceTo: pTo,
      pricePerPerson: isCustom ? basePrice : Math.round((pFrom + pTo) / 4),
      location: "Trung tâm thành phố",
      image: isCustom
        ? ""
        : image ||
        "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=800",
      images: isCustom
        ? []
        : [
          image ||
          "https://images.unsplash.com/photo-1555939594-58d7cb561ad1?w=800",
        ],
      rating: 4.8,
      status: "approved",
    };
  };

  const handleAddMealFromService = (
    dIdx: number,
    mIdx: number,
    serv: Service,
  ) => {
    const day = itinerary[dIdx];
    const meal = day.meals?.[mIdx];
    if (!meal) return;

    const isCustomServ = isDirectoryOrCustomItem(serv);
    const isStandardEmpty =
      !meal.serviceName ||
      meal.serviceName === "Nhà hàng địa phương" ||
      meal.serviceName === "Nhà hàng theo tour" ||
      (meal.supplierSource === "AGENCY_SUPPLIER" || meal.isCustom
        ? !!meal.serviceId || !meal.supplier ||
        !(meal.supplier.address || meal.supplier.area) || Number(meal.supplier.referencePrice) <= 0
        : !meal.serviceId || !/^\d+$/.test(meal.serviceId));

    const refPrice = isCustomServ
      ? serv.pricePerPerson || serv.price || 150000
      : getMealRefPricePerPerson(serv);
    const supplier = (serv as Service & { supplier?: TourMeal["supplier"] }).supplier || {
      address: serviceAddress(serv),
      area: serv.province,
      ...(isCustomServ ? { referencePrice: serv.price, conditions: serv.description } : {}),
    };

    if (isStandardEmpty) {
      updateMealField(dIdx, mIdx, {
        serviceName: serv.name,
        description: serv.description || "Thực đơn đặc sản theo tour",
        pricePerPerson: refPrice,
        serviceId: isCustomServ ? undefined : serv.id,
        supplierSource: isCustomServ ? "AGENCY_SUPPLIER" : "PLATFORM_PARTNER",
        agencySupplierId: (serv as any).agencySupplierId,
        supplier,
        image: isCustomServ ? "" : serv.image,
        providerName: serv.providerName,
        isCustom: isCustomServ,
      });
      triggerCardFlash(`meal-${dIdx}-${mIdx}-standard`);
    } else {
      const newAltId = `alt-meal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
      const newAlt: TourAlternativeMeal = {
        id: newAltId,
        restaurantName: serv.name,
        description: serv.description || "Thực đơn lựa chọn đổi món",
        priceDifference: 0,
        price: refPrice,
        priceFrom: serv.priceFrom,
        priceTo: serv.priceTo,
        image: isCustomServ ? "" : serv.image,
        serviceId: isCustomServ ? undefined : serv.id,
        supplierSource: isCustomServ ? "AGENCY_SUPPLIER" : "PLATFORM_PARTNER",
        agencySupplierId: (serv as any).agencySupplierId,
        supplier,
        providerName: serv.providerName,
        isCustom: isCustomServ,
      };
      addAlternativeMeal(dIdx, mIdx, newAlt);
      triggerCardFlash(`meal-${dIdx}-${mIdx}-${newAltId}`);
    }
  };

  const handleSetDefaultMeal = (
    dIdx: number,
    mIdx: number,
    targetAltIndex: number,
  ) => {
    const day = itinerary[dIdx];
    const meal = day.meals?.[mIdx];
    if (!meal) return;

    const alts = [...(meal.alternativeMeals || [])];
    if (targetAltIndex < 0 || targetAltIndex >= alts.length) return;

    const chosenAlt = alts[targetAltIndex];
    const oldBasePrice =
      meal.pricePerPerson ||
      Number(meal.supplier?.referencePrice) ||
      150000;
    const newBasePrice =
      chosenAlt.price ||
      Number(chosenAlt.supplier?.referencePrice) ||
      oldBasePrice;

    const oldStandardAsAlt: TourAlternativeMeal = {
      id: `alt-meal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      restaurantName: meal.serviceName || "Nhà hàng theo tour",
      priceDifference: 0,
      description: meal.description || "",
      image: meal.image,
      serviceId: meal.serviceId,
      supplierSource: meal.supplierSource,
      agencySupplierId: meal.agencySupplierId,
      supplier: meal.supplier,
      providerName: meal.providerName,
      price: oldBasePrice,
      isCustom: meal.isCustom,
    };

    alts.splice(targetAltIndex, 1, oldStandardAsAlt);

    updateMealField(dIdx, mIdx, {
      serviceName: chosenAlt.restaurantName,
      description: chosenAlt.description || "",
      pricePerPerson: newBasePrice,
      serviceId: chosenAlt.serviceId,
      supplierSource: chosenAlt.supplierSource,
      agencySupplierId: chosenAlt.agencySupplierId,
      supplier: chosenAlt.supplier,
      image: chosenAlt.image,
      providerName: chosenAlt.providerName,
      isCustom: chosenAlt.isCustom,
    });

    const updated = [...itinerary];
    updated[dIdx].meals![mIdx].alternativeMeals = alts;
    setItinerary(updated);
  };

  const handleRemoveSingleMealCard = (
    dIdx: number,
    mIdx: number,
    cardKey: string,
  ) => {
    const day = itinerary[dIdx];
    const meal = day.meals?.[mIdx];
    if (!meal) return;

    if (cardKey === "standard") {
      const alts = meal.alternativeMeals || [];
      if (alts.length > 0) {
        const first = alts[0];
        updateMealField(dIdx, mIdx, {
          serviceName: first.restaurantName,
          description: first.description || "",
          pricePerPerson: first.price || first.priceDifference || 150000,
          serviceId: first.serviceId,
          supplierSource: first.supplierSource, agencySupplierId: first.agencySupplierId, supplier: first.supplier,
          image: first.image,
          providerName: first.providerName,
          isCustom: first.isCustom,
        });
        const updated = [...itinerary];
        updated[dIdx].meals![mIdx].alternativeMeals = alts.slice(1);
        setItinerary(updated);
      } else {
        updateMealField(dIdx, mIdx, {
          serviceName: "",
          description: "",
          pricePerPerson: 0,
          serviceId: undefined,
          supplierSource: undefined, agencySupplierId: undefined, supplier: undefined,
          image: undefined,
          providerName: undefined,
          isCustom: false,
        });
      }
    } else {
      removeAlternativeMeal(dIdx, mIdx, cardKey);
    }
  };

  const handleBulkDeleteMeals = async (
    dIdx: number,
    mIdx: number,
    mealKey: string,
  ) => {
    const selected = selectedMealKeys[mealKey] || [];
    if (selected.length === 0) return;
    if (
      !(await confirmAction(
        `Bạn có chắc chắn muốn xóa ${selected.length} nhà hàng / quán ăn đã chọn không?`,
      ))
    )
      return;

    const day = itinerary[dIdx];
    const meal = day.meals?.[mIdx];
    if (!meal) return;

    const shouldRemoveStandard = selected.includes("standard");
    const altsToKeep = (meal.alternativeMeals || []).filter(
      (a) => !selected.includes(a.id),
    );

    const updated = [...itinerary];
    if (shouldRemoveStandard) {
      if (altsToKeep.length > 0) {
        const first = altsToKeep[0];
        updated[dIdx].meals![mIdx] = {
          ...meal,
          serviceName: first.restaurantName,
          description: first.description || "",
          pricePerPerson: first.price || first.priceDifference || 150000,
          serviceId: first.serviceId,
          supplierSource: first.supplierSource, agencySupplierId: first.agencySupplierId, supplier: first.supplier,
          image: first.image,
          providerName: first.providerName,
          isCustom: first.isCustom,
          alternativeMeals: altsToKeep.slice(1),
        };
      } else {
        updated[dIdx].meals![mIdx] = {
          ...meal,
          serviceName: "",
          description: "",
          pricePerPerson: 0,
          serviceId: undefined,
          supplierSource: undefined, agencySupplierId: undefined, supplier: undefined,
          image: undefined,
          providerName: undefined,
          isCustom: false,
          alternativeMeals: [],
        };
      }
    } else {
      updated[dIdx].meals![mIdx].alternativeMeals = altsToKeep;
    }
    setItinerary(updated);
    setSelectedMealKeys((prev) => ({ ...prev, [mealKey]: [] }));
  };

  const addHotel = () => {
    const newId = `hotel-${Date.now()}`;
    const newHotel: TourHotel = {
      id: newId,
      name: "Khách sạn / Resort mới",
      destination: destination || "Điểm đến",
      nights: 1,
      stars: 4,
      pricePerNight: 1500000,
      description: "",
      address: "",
      allowCustomHotelRequest: true,
      alternativeHotels: [],
      createdByCompanyId: company.id,
      createdByCompanyName: company.name,
    };
    setHotels((prev) => [...prev, newHotel]);
    setExpandedHotelId(newId);
  };

  const removeHotel = (id: string) => {
    if (hotels.length > 1) {
      setHotels((prev) => prev.filter((h) => h.id !== id));
    }
  };

  const updateHotel = (id: string, updates: Partial<TourHotel>) => {
    setHotels((prev) =>
      prev.map((h) => (h.id === id ? { ...h, ...updates } : h)),
    );
  };

  // Helpers for Alternative / Upgrade Hotels
  const addAlternativeHotel = (
    hotelId: string,
    prefill?: Partial<TourAlternativeHotel>,
  ) => {
    const newAlt: TourAlternativeHotel = {
      ...prefill,
      id:
        prefill?.id ||
        `alt-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: prefill?.name || "Khách sạn / Resort nâng cấp",
      stars: prefill?.stars ?? 4,
      priceDifference: prefill?.priceDifference ?? 0,
      description:
        prefill?.description ||
        "Không gian nghỉ dưỡng cao cấp, tiện nghi sang trọng",
      address: prefill?.address || "",
    };
    setHotels((prev) =>
      prev.map((h) => {
        if (h.id === hotelId) {
          return {
            ...h,
            alternativeHotels: [...(h.alternativeHotels || []), newAlt],
          };
        }
        return h;
      }),
    );
  };

  const updateAlternativeHotel = (
    hotelId: string,
    altId: string,
    updates: Partial<TourAlternativeHotel>,
  ) => {
    setHotels((prev) =>
      prev.map((h) => {
        if (h.id === hotelId) {
          return {
            ...h,
            alternativeHotels: (h.alternativeHotels || []).map((alt) =>
              alt.id === altId ? { ...alt, ...updates } : alt,
            ),
          };
        }
        return h;
      }),
    );
  };

  const removeAlternativeHotel = (hotelId: string, altId: string) => {
    setHotels((prev) =>
      prev.map((h) => {
        if (h.id === hotelId) {
          return {
            ...h,
            alternativeHotels: (h.alternativeHotels || []).filter(
              (alt) => alt.id !== altId,
            ),
          };
        }
        return h;
      }),
    );
  };

  // Tab 2 - Section 2: Chế độ ẩm thực & Bữa ăn (Có thể thêm hoặc xóa)
  const [expandedMealKey, setExpandedMealKey] = useState<string | null>(null);
  const [showAddMealForm, setShowAddMealForm] = useState(false);
  const [newMealDay, setNewMealDay] = useState(1);
  const [newMealType, setNewMealType] = useState<
    "breakfast" | "lunch" | "dinner"
  >("lunch");
  const [newMealRestaurant, setNewMealRestaurant] = useState("");
  const [newMealDesc, setNewMealDesc] = useState("");
  const [newMealPrice, setNewMealPrice] = useState(120000);

  const handleAddMeal = () => {
    const dayIdx = itinerary.findIndex((d) => d.day === newMealDay);
    if (dayIdx >= 0) {
      const updated = [...itinerary];
      const dayMeals = [...(updated[dayIdx].meals || [])];
      const label =
        newMealType === "lunch"
          ? "Ăn trưa"
          : newMealType === "dinner"
            ? "Ăn tối"
            : "Ăn sáng";
      dayMeals.push({
        type: newMealType,
        serviceName: newMealRestaurant.trim() || `Nhà hàng đặc sản (${label})`,
        description:
          newMealDesc.trim() || "Thực đơn tiêu chuẩn theo chương trình tour",
        pricePerPerson: newMealPrice || 120000,
        createdByCompanyId: company.id,
        createdByCompanyName: company.name,
      });
      updated[dayIdx].meals = dayMeals;
      setItinerary(updated);
      setNewMealRestaurant("");
      setNewMealDesc("");
      setShowAddMealForm(false);
    }
  };

  const removeMeal = (dayIdx: number, mealIdx: number) => {
    const updated = [...itinerary];
    const currentMeals = updated[dayIdx].meals || [];
    updated[dayIdx].meals = currentMeals.filter((_, i) => i !== mealIdx);
    setItinerary(updated);
  };

  const addMealToDay = (
    dayIdx: number,
    mealType: "lunch" | "dinner" | "breakfast" = "lunch",
  ) => {
    const updated = [...itinerary];
    const dayMeals = [...(updated[dayIdx].meals || [])];
    if (dayMeals.some((m) => m.type === mealType)) {
      toast.warning(
        `Ngày ${updated[dayIdx].day} đã có bữa ${mealType === "breakfast" ? "sáng" : mealType === "lunch" ? "trưa" : "tối"}. Mỗi ngày chỉ thiết lập tối đa 1 bữa cho mỗi buổi.`,
      );
      return;
    }
    const defaultTime =
      mealType === "breakfast"
        ? "07:30"
        : mealType === "dinner"
          ? "18:30"
          : "12:00";
    const newMeal: TourMeal = {
      type: mealType,
      time: defaultTime,
      serviceName: "",
      description: "",
      pricePerPerson: 0,
      allowCustomMealRequest: false,
      alternativeMeals: [],
      createdByCompanyId: company.id,
      createdByCompanyName: company.name,
    };
    preserveDayOrder(updated[dayIdx], `meal:${newMeal.id || dayMeals.length}`);
    dayMeals.push(newMeal);
    updated[dayIdx].meals = dayMeals;
    setItinerary(updated);
    setExpandedMealKey(
      `${updated[dayIdx].id}-${mealType}-${dayMeals.length - 1}`,
    );
  };

  // Helper methods for Alternative Meals (Đổi món / nhà hàng)
  const addAlternativeMeal = (
    dayIdx: number,
    mealIdx: number,
    prefill?: Partial<TourAlternativeMeal>,
  ) => {
    const updated = [...itinerary];
    const currentMeals = updated[dayIdx].meals || [];
    if (!currentMeals[mealIdx]) return;
    const targetMeal = currentMeals[mealIdx];
    const newAlt: TourAlternativeMeal = {
      ...prefill,
      id:
        prefill?.id ||
        `alt-meal-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      restaurantName: prefill?.restaurantName || "Nhà hàng đổi món / nâng cấp",
      priceDifference: prefill?.priceDifference ?? 0,
      description:
        prefill?.description || "Thực đơn phong phú, không gian ấm cúng",
      address: prefill?.address || "",
    };
    currentMeals[mealIdx] = {
      ...targetMeal,
      alternativeMeals: [...(targetMeal.alternativeMeals || []), newAlt],
    };
    updated[dayIdx].meals = currentMeals;
    setItinerary(updated);
  };

  const updateAlternativeMeal = (
    dayIdx: number,
    mealIdx: number,
    altId: string,
    updates: Partial<TourAlternativeMeal>,
  ) => {
    const updated = [...itinerary];
    const currentMeals = updated[dayIdx].meals || [];
    if (!currentMeals[mealIdx]) return;
    const targetMeal = currentMeals[mealIdx];
    currentMeals[mealIdx] = {
      ...targetMeal,
      alternativeMeals: (targetMeal.alternativeMeals || []).map((alt) =>
        alt.id === altId ? { ...alt, ...updates } : alt,
      ),
    };
    updated[dayIdx].meals = currentMeals;
    setItinerary(updated);
  };

  const removeAlternativeMeal = (
    dayIdx: number,
    mealIdx: number,
    altId: string,
  ) => {
    const updated = [...itinerary];
    const currentMeals = updated[dayIdx].meals || [];
    if (!currentMeals[mealIdx]) return;
    const targetMeal = currentMeals[mealIdx];
    currentMeals[mealIdx] = {
      ...targetMeal,
      alternativeMeals: (targetMeal.alternativeMeals || []).filter(
        (alt) => alt.id !== altId,
      ),
    };
    updated[dayIdx].meals = currentMeals;
    setItinerary(updated);
  };

  const updateMealField = (
    dayIdx: number,
    mealIdx: number,
    updates: Partial<TourMeal>,
  ) => {
    const updated = [...itinerary];
    const currentMeals = updated[dayIdx].meals || [];
    if (!currentMeals[mealIdx]) return;
    currentMeals[mealIdx] = {
      ...currentMeals[mealIdx],
      ...updates,
      createdByCompanyId: company.id,
      createdByCompanyName: company.name,
    };
    updated[dayIdx].meals = currentMeals;
    setItinerary(updated);
  };

  // Tab 2: Lịch trình chi tiết
  const [itinerary, setItinerary] = useState<DailyItinerary[]>(() =>
    tour?.itinerary?.length ? structuredClone(tour.itinerary)
      : emptyTourDays(numberOfDays, destination),
  );

  // Tab 3: Bảng giá vé theo độ tuổi
  useEffect(() => {
    setHotels((rows) => rows.map((h) => {
      const normalized = normalizeLegacyService(h, h.pricePerNight, h.destination || destination);
      return {
        ...normalized, alternativeHotels: normalized.alternativeHotels?.map((a) =>
          normalizeLegacyService(a, a.price ?? a.pricePerNight, h.destination || destination))
      };
    }));
    setItinerary((days) => days.map((day) => ({
      ...day,
      meals: day.meals?.map((m) => {
        const normalized = normalizeLegacyService(m, m.pricePerPerson, day.destinationCity || destination);
        return {
          ...normalized, alternativeMeals: normalized.alternativeMeals?.map((a) =>
            normalizeLegacyService(a, a.price, day.destinationCity || destination))
        };
      })
    })));
  }, []);

  const [priceTable, setPriceTable] = useState<TourPriceRow[]>(
    tour?.priceTable && tour.priceTable.length > 0
      ? JSON.parse(JSON.stringify(tour.priceTable))
      : [
        // Giá để trống (0) cho Agency tự nhập; backend chặn hoàn tất / mở bán khi chưa có giá.
        {
          ageGroup: "adult",
          ageGroupLabel: "Người lớn (từ 12 tuổi)",
          ageRange: "Từ 12 tuổi trở lên",
          minAge: 12,
          maxAge: 120,
          price: 0,
        },
        {
          ageGroup: "child_2_11",
          ageGroupLabel: "Trẻ em (2–11 tuổi)",
          ageRange: "Từ 2 đến 11 tuổi",
          minAge: 2,
          maxAge: 11,
          price: 0,
        },
        {
          ageGroup: "child_under_2",
          ageGroupLabel: "Em bé (dưới 2 tuổi)",
          ageRange: "Dưới 2 tuổi",
          minAge: 0,
          maxAge: 1,
          price: 0,
        },
      ],
  );

  const handleAddPriceRow = () => {
    if (!isLeadCompany) {
      toast.warning(
        "Chỉ đơn vị chủ trì (Lead) mới có quyền thêm phân loại giá vé cho tour liên minh!",
      );
      return;
    }
    const newRow: TourPriceRow = {
      tierKey: `tier-${crypto.randomUUID()}`,
      ageGroup: `custom_${Date.now()}`,
      ageGroupLabel: "Khung giá mới (VD: Người cao tuổi)",
      ageRange: "Từ 60 tuổi trở lên",
      minAge: 60,
      maxAge: 120,
      price: Math.round(price * 0.8) || 2000000,
    };
    setPriceTable([...priceTable, newRow]);
  };

  const handleRemovePriceRow = (index: number) => {
    if (!isLeadCompany) {
      toast.warning("Chỉ đơn vị chủ trì (Lead) mới có quyền xóa phân loại giá vé!");
      return;
    }
    if (priceTable.length <= 1) {
      toast.warning("Cần giữ lại ít nhất 1 khung giá vé cho tour!");
      return;
    }
    setPriceTable(priceTable.filter((_, i) => i !== index));
  };

  const handleResetDefaultPriceRows = () => {
    if (!isLeadCompany) {
      toast.warning(
        "Chỉ đơn vị chủ trì (Lead) mới có quyền khôi phục mẫu phân loại chuẩn!",
      );
      return;
    }
    const base = price || 0;
    setPriceTable([
      {
        ageGroup: "adult",
        ageGroupLabel: "Người lớn (từ 12 tuổi)",
        ageRange: "Từ 12 tuổi trở lên",
        minAge: 12,
        maxAge: 120,
        price: base,
      },
      {
        ageGroup: "child_2_11",
        ageGroupLabel: "Trẻ em (2–11 tuổi)",
        ageRange: "Từ 2 đến 11 tuổi",
        minAge: 2,
        maxAge: 11,
        price: Math.round(base * 0.7),
      },
      {
        ageGroup: "child_under_2",
        ageGroupLabel: "Em bé (dưới 2 tuổi)",
        ageRange: "Dưới 2 tuổi",
        minAge: 0,
        maxAge: 1,
        price: 0,
      },
    ]);
  };

  // Tự động đồng bộ Bảng giá vé trọn gói từ Ma Trận Báo Giá Liên Minh khi là tour Liên minh
  useEffect(() => {
    if (isCoHostedTour && !ownershipCollaboration && coHostsList.length > 0) {
      setPriceTable((prev) => {
        return prev.map((row) => {
          const tot = coHostsList.reduce(
            (sum, ch) => sum + getPartnerQuoteForRow(ch, row),
            0,
          );
          return { ...row, price: tot };
        });
      });
    }
  }, [
    isCoHostedTour,
    coHostsList.length,
    myQuoteAdult,
    myQuoteChild,
    myQuoteInfant,
    myCustomQuotes,
  ]);

  // Tab 4: Quy định & Chính sách
  // Đây chỉ là bộ gợi ý cơ bản khi tạo tour mới. Mỗi Agency/tour tự thêm, sửa, xóa tùy ý; tour đã có nội dung thì giữ nguyên.
  const [inclusionItems, setInclusionItems] = useState<OwnedTextItem[]>(() =>
    initOwnedText(
      tour?.ownedInclusions,
      tour?.inclusions,
      isLeadCompany
        ? [
            "Xe du lịch máy lạnh đưa đón và tham quan theo chương trình.",
            "Khách sạn theo tiêu chuẩn trong chương trình (2 khách/phòng; khách lẻ có thể ghép 3 khách/phòng).",
            "Các bữa ăn theo chương trình.",
            "Vé tham quan một lần tại các điểm có trong lịch trình.",
            "Hướng dẫn viên tiếng Việt đi theo đoàn suốt tuyến.",
            "Bảo hiểm du lịch theo quy định.",
            "Nước suối 0,5 lít/khách/ngày.",
          ]
        : [],
      "inc",
      defaultTextOwnerId,
    ),
  );
  const inclusions = inclusionItems.map((x) => x.text);
  const [exclusionItems, setExclusionItems] = useState<OwnedTextItem[]>(() =>
    initOwnedText(
      tour?.ownedExclusions,
      tour?.exclusions,
      isLeadCompany
        ? [
            "Chi phí cá nhân ngoài chương trình: giặt ủi, điện thoại, mua sắm, minibar…",
            "Đồ uống trong các bữa ăn.",
            "Phụ thu phòng đơn (nếu quý khách muốn ở riêng).",
            "Các dịch vụ, điểm tham quan tự chọn không có trong lịch trình.",
            "Thuế VAT (nếu quý khách cần xuất hóa đơn).",
          ]
        : [],
      "exc",
      defaultTextOwnerId,
    ),
  );
  const exclusions = exclusionItems.map((x) => x.text);
  const [regulationItems, setRegulationItems] = useState<OwnedTextItem[]>(() =>
    initOwnedText(
      tour?.ownedRegulations,
      tour?.regulations,
      isLeadCompany
        ? [
            "Quý khách vui lòng có mặt tại điểm hẹn trước giờ khởi hành 15–30 phút.",
            "Mang theo CCCD hoặc hộ chiếu bản gốc còn hiệu lực; trẻ em dưới 14 tuổi mang giấy khai sinh (bản chính hoặc bản sao chứng thực).",
            "Trẻ em phải đi cùng cha mẹ hoặc người giám hộ.",
            "Người cao tuổi, phụ nữ mang thai hoặc quý khách có bệnh lý vui lòng báo trước khi đặt tour.",
            "Thứ tự điểm tham quan có thể thay đổi do thời tiết, giao thông nhưng vẫn đảm bảo đủ các điểm trong chương trình.",
            "Dịch vụ không sử dụng trong chương trình không được hoàn lại.",
            "Thanh toán, đổi/hủy tour và hoàn tiền thực hiện theo điều khoản đặt tour và chính sách hiển thị khi đặt tour.",
          ]
        : [],
      "pol",
      defaultTextOwnerId,
    ),
  );
  const regulations = regulationItems.map((x) => x.text);
  const [companyNote, setCompanyNote] = useState(
    tour?.companyNote ??
    `${(company?.name || "CÔNG TY LỮ HÀNH").toUpperCase()} KÍNH CHÚC QUÝ KHÁCH MỘT CHUYẾN ĐI THÚ VỊ VÀ Ý NGHĨA!`,
  );

  const [newInclusion, setNewInclusion] = useState("");
  const [newExclusion, setNewExclusion] = useState("");
  const [newRegulation, setNewRegulation] = useState("");

  const [previewActiveTab, setPreviewActiveTab] = useState<
    "program" | "regulations" | "pricing" | "custom" | "reviews"
  >("program");
  const [previewExpandedDays, setPreviewExpandedDays] = useState<Set<string>>(
    new Set([itinerary[0]?.id || "day-1"]),
  );

  const togglePreviewDay = (id: string) => {
    setPreviewExpandedDays((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  // Preview files locally; Cloudinary receives them only in the save request.
  const handleFileUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = Array.from(e.target.files || []);
    setSaveError("");
    try {
      const urls = stagedImages.stage(files);
      setImageOwners((prev) => ({
        ...prev,
        ...Object.fromEntries(urls.map((u, i) => [u, { id: `img-${Date.now()}-${i}`, agencyId: company.id }])),
      }));
      setImages(prev => [...prev, ...urls]);
    } catch (error) { setSaveError(error instanceof Error ? error.message : "Không thể chọn ảnh"); }
    finally { e.target.value = ""; }
  };

  const removeImage = (idx: number) => {
    setImages(previous => previous.filter((_, i) => i !== idx));
    setThumbnailIndex(current => current === idx ? 0 : current > idx ? current - 1 : current);
  };

  // Drag and drop state & swap for attraction points
  const [draggedLocation, setDraggedLocation] = useState<{
    dayIdx: number;
    locIdx: number;
  } | null>(null);
  const [dragOverLocation, setDragOverLocation] = useState<{
    dayIdx: number;
    locIdx: number;
  } | null>(null);

  const parseTimeToMinutes = (timeStr?: string): number => {
    if (!timeStr) return 9999;
    const clean = timeStr.trim().toLowerCase();
    const match = clean.match(/(\d{1,2})(?:[:h](\d{0,2}))?/);
    if (!match) return 9999;
    const hours = parseInt(match[1], 10);
    const mins = match[2] ? parseInt(match[2], 10) : 0;
    return hours * 60 + mins;
  };

  const dayTimelineEntries = (day: DailyItinerary) => [
    ...(day.locations || []).map((loc, index) => ({ key: `location:${loc.id || index}`, minutes: parseTimeToMinutes(loc.time) })),
    ...(day.meals || []).map((meal, index) => ({ key: `meal:${meal.id || index}`, minutes: parseTimeToMinutes(meal.time) })),
    ...(day.scheduleEvents || []).map((event, index) => ({ key: `schedule:${event.id || index}`, minutes: parseTimeToMinutes(event.time) })),
  ];

  const preserveDayOrder = (day: DailyItinerary, addedKey?: string) => {
    const entries = dayTimelineEntries(day);
    setTimelineOrders(previous => ({
      ...previous, [day.id]: addedKey
        ? appendTimeline(entries, previous[day.id], addedKey)
        : orderTimeline(entries, previous[day.id]).map(entry => entry.key)
    }));
  };

  const updateLocationTime = (
    dayIdx: number,
    locIdx: number,
    newTime: string,
  ) => {
    const updated = [...itinerary];
    if (updated[dayIdx]?.locations?.[locIdx]) {
      preserveDayOrder(updated[dayIdx]);
      updated[dayIdx].locations[locIdx].time = newTime;
      setItinerary(updated);
    }
  };

  const updateMealTime = (dayIdx: number, mealIdx: number, newTime: string) => {
    const updated = [...itinerary];
    if (updated[dayIdx]?.meals?.[mealIdx]) {
      preserveDayOrder(updated[dayIdx]);
      updated[dayIdx].meals[mealIdx].time = newTime;
      setItinerary(updated);
    }
  };

  const handleSortDayByTime = (dayIdx: number) => {
    const id = itinerary[dayIdx]?.id;
    if (id) setTimelineOrders(previous => { const next = { ...previous }; delete next[id]; return next; });
  };

  const moveTimelineItem = (dayIdx: number, from: number, to: number, items: Array<{ key: string; minutes: number }>) => {
    const id = itinerary[dayIdx]?.id;
    if (id) setTimelineOrders(previous => ({ ...previous, [id]: moveTimeline(items, from, to) }));
  };

  const moveLocation = (dayIdx: number, fromIdx: number, toIdx: number) => {
    const day = itinerary[dayIdx]; if (!day) return;
    const entries = orderTimeline([
      ...day.locations.map((loc, index) => ({ key: `location:${loc.id || index}`, minutes: parseTimeToMinutes(loc.time) })),
      ...(day.meals || []).map((meal, index) => ({ key: `meal:${meal.id || index}`, minutes: parseTimeToMinutes(meal.time) })),
      ...(day.scheduleEvents || []).map((event, index) => ({ key: `schedule:${event.id || index}`, minutes: parseTimeToMinutes(event.time) })),
    ], timelineOrders[day.id]);
    const from = entries.findIndex(entry => entry.key === `location:${day.locations[fromIdx]?.id || fromIdx}`);
    const to = entries.findIndex(entry => entry.key === `location:${day.locations[toIdx]?.id || toIdx}`);
    moveTimelineItem(dayIdx, from, to, entries);
  };

  // Helpers for Days
  const addDay = () => {
    const nextDayNum = itinerary.length + 1;
    const nextNights = Math.max(0, nextDayNum - 1);
    const newDay: DailyItinerary = {
      ...emptyTourDays(1, destination)[0], id: `day-${Date.now()}`, day: nextDayNum,
      createdByCompanyId: company.id, createdByCompanyName: company.name,
    };
    const updated = [...itinerary, newDay];
    setItinerary(updated);
    setNumberOfDays(nextDayNum);
    setNumberOfNights(nextNights);
    setDuration(`${nextDayNum} ngày ${nextNights} đêm`);
  };

  const removeDay = (idx: number) => {
    if (itinerary.length <= 1) return;
    const updated = itinerary
      .filter((_, i) => i !== idx)
      .map((d, i) => ({
        ...d,
        day: i + 1,
      }));
    const daysCount = updated.length;
    const nightsCount = Math.max(0, daysCount - 1);
    setItinerary(updated);
    setNumberOfDays(daysCount);
    setNumberOfNights(nightsCount);
    setDuration(`${daysCount} ngày ${nightsCount} đêm`);
  };

  const addLocationToDay = (
    dayIdx: number,
    locationName?: string,
    defaultTime?: string,
  ) => {
    const updated = [...itinerary];
    const currentLocs = updated[dayIdx]?.locations
      ? [...updated[dayIdx].locations]
      : [];

    let time = defaultTime;
    if (!time) {
      if (currentLocs.length === 0) time = "08:30";
      else if (currentLocs.length === 1) time = "10:00";
      else if (currentLocs.length === 2) time = "14:30";
      else if (currentLocs.length === 3) time = "16:00";
      else time = "17:30";
    }

    currentLocs.push({
      id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      name: locationName || "Điểm tham quan mới",
      address: "",
      time: time,
      createdByCompanyId: company.id,
      createdByCompanyName: company.name,
    });
    preserveDayOrder(updated[dayIdx], `location:${currentLocs[currentLocs.length - 1].id}`);
    updated[dayIdx].locations = currentLocs;
    setItinerary(updated);
  };

  const [attractionImportError, setAttractionImportError] = useState<string | null>(null);
  const attractionFileRef = useRef<HTMLInputElement | null>(null);

  const downloadAttractionTemplate = () => {
    const sheet = XLSX.utils.json_to_sheet(ATTRACTION_TEMPLATE_ROWS);
    sheet["!cols"] = [{ wch: 10 }, { wch: 18 }, { wch: 40 }];
    const book = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(book, sheet, "Diem_Tham_Quan");
    XLSX.writeFile(book, "Mau_Diem_Tham_Quan.xlsx");
  };

  const importAttractions = (file: File) => {
    setAttractionImportError(null);
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const book = XLSX.read(event.target?.result as ArrayBuffer, { type: "array" });
        const sheet = book.Sheets[book.SheetNames[0]];
        if (!sheet) throw new Error("File Excel không có sheet nào.");
        const { items, errors } = parseAttractionRows(XLSX.utils.sheet_to_json(sheet, { defval: "" }), itinerary.length);
        if (errors.length) throw new Error(`File có ${errors.length} dòng lỗi, vui lòng sửa rồi tải lại: ${errors.join("; ")}.`);
        if (!items.length) throw new Error("File không có dòng điểm tham quan nào.");
        const fold = (value: string) => value.trim().toLowerCase();
        const changed = new Set<string>();
        let added = 0;
        const updated = itinerary.map((day, index) => {
          const rows = items.filter((item) => item.day === index + 1)
            .filter((item) => !(day.locations || []).some((loc) => fold(loc.name) === fold(item.name) && loc.time === item.time));
          if (!rows.length) return day;
          changed.add(day.id); added += rows.length;
          return { ...day, locations: [...(day.locations || []), ...rows.map((item) => ({
            id: `loc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
            name: item.name, address: "", time: item.time,
            createdByCompanyId: company.id, createdByCompanyName: company.name,
          }))] };
        });
        setItinerary(updated);
        // Điểm nhập từ file đã có giờ: xếp lại các ngày bị thay đổi theo giờ.
        setTimelineOrders((previous) => { const next = { ...previous }; changed.forEach((id) => delete next[id]); return next; });
        toast.success(added ? `Đã thêm ${added} điểm tham quan từ file ${file.name}.` : "Các điểm tham quan trong file đã có sẵn trong lịch trình.");
      } catch (error) {
        setAttractionImportError(error instanceof Error ? error.message : "Không đọc được file Excel.");
      } finally {
        if (attractionFileRef.current) attractionFileRef.current.value = "";
      }
    };
    reader.onerror = () => setAttractionImportError("Không thể đọc file đã chọn.");
    reader.readAsArrayBuffer(file);
  };

  // Tab 4: nhập "Giá bao gồm / không bao gồm / Lưu ý" từ 1 file Excel 3 sheet (hoặc 1 sheet 3 cột).
  const [policyImportError, setPolicyImportError] = useState<string | null>(null);
  const policyFileRef = useRef<HTMLInputElement | null>(null);

  const downloadPolicyTemplate = () => {
    const book = XLSX.utils.book_new();
    for (const [name, items] of Object.entries(POLICY_TEMPLATE)) {
      const sheet = XLSX.utils.aoa_to_sheet([[name], ...items.map((item) => [item])]);
      sheet["!cols"] = [{ wch: 90 }];
      XLSX.utils.book_append_sheet(book, sheet, name);
    }
    XLSX.writeFile(book, "Mau_Quy_Dinh_Chinh_Sach.xlsx");
  };

  const importPolicies = (file: File) => {
    setPolicyImportError(null);
    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const book = XLSX.read(event.target?.result as ArrayBuffer, { type: "array" });
        const sheets = Object.fromEntries(book.SheetNames.map((name) =>
          [name, XLSX.utils.sheet_to_json<unknown[]>(book.Sheets[name], { header: 1, defval: "" })]));
        const result = parsePolicySheets(sheets);
        if (result.errors.length) throw new Error(`File có ${result.errors.length} dòng lỗi, vui lòng sửa rồi tải lại: ${result.errors.join("; ")}.`);
        const fold = (value: string) => value.trim().toLowerCase();
        let added = 0;
        const merge = (current: OwnedTextItem[], texts: string[], prefix: string) => {
          const fresh = texts.filter((text) => !current.some((item) => fold(item.text) === fold(text)));
          added += fresh.length;
          return [...current, ...fresh.map((text) => ({ id: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text, agencyId: company.id }))];
        };
        if (!result.included.length && !result.excluded.length && !result.notes.length)
          throw new Error('Không tìm thấy mục nào. File cần các sheet "Bao gồm", "Không bao gồm", "Lưu ý" (hoặc 3 cột cùng tên).');
        setInclusionItems((items) => merge(items, result.included, "inc"));
        setExclusionItems((items) => merge(items, result.excluded, "exc"));
        setRegulationItems((items) => merge(items, result.notes, "reg"));
        toast.success(`Đã nhập từ ${file.name}: ${result.included.length} mục bao gồm, ${result.excluded.length} mục không bao gồm, ${result.notes.length} lưu ý (bỏ qua mục đã có).`);
      } catch (error) {
        setPolicyImportError(error instanceof Error ? error.message : "Không đọc được file Excel.");
      } finally {
        if (policyFileRef.current) policyFileRef.current.value = "";
      }
    };
    reader.onerror = () => setPolicyImportError("Không thể đọc file đã chọn.");
    reader.readAsArrayBuffer(file);
  };

  const removeLocationFromDay = (dayIdx: number, locIdx: number) => {
    const updated = [...itinerary];
    if (updated[dayIdx]?.locations) {
      updated[dayIdx].locations = updated[dayIdx].locations.filter(
        (_, i) => i !== locIdx,
      );
      setItinerary(updated);
    }
  };

  const addScheduleEventToDay = (dayIdx: number) => {
    const updated = [...itinerary];
    const day = updated[dayIdx];
    const event = {
      id: `schedule-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      time: "08:00",
      text: "Mốc lịch trình mới",
      createdByCompanyId: company.id,
      createdByCompanyName: company.name,
    };
    preserveDayOrder(day, `schedule:${event.id}`);
    updated[dayIdx] = { ...day, scheduleEvents: [...(day.scheduleEvents || []), event] };
    setItinerary(updated);
  };

  const handleSubmit = async (
    mode: "save" | "draft" | "complete_hidden" | "complete_public" = "save",
    createNewVersion = false,
  ) => {
    if (props.customerMode) {
      setSaving(true); setSaveError("");
      try { await onSubmit({ itinerary: structuredClone(itinerary), hotels: structuredClone(hotels) }); }
      catch (error) { setSaveError(error instanceof Error ? error.message : "Không gửi được yêu cầu thay đổi."); }
      finally { setSaving(false); }
      return;
    }
    const saveState = publicTourSaveState(tour);
    const isDraft = isCustom && mode === "draft";
    const prepareSupplier = <T extends TourHotel | TourAlternativeHotel | TourMeal | TourAlternativeMeal>(
      item: T, type: "HOTEL" | "RESTAURANT", referencePrice: number, area: string,
    ): T => {
      const normalized = normalizeLegacyService(item, referencePrice, area);
      const saved = (type === "HOTEL" ? savedHotels : savedRestaurants)
        .find((supplier) => supplier.id === normalized.agencySupplierId);
      if (!saved) return normalized;
      return {
        ...normalized, serviceId: undefined, supplierSource: "AGENCY_SUPPLIER",
        isCustom: true, providerName: "Nhà cung cấp của agency",
        supplier: {
          address: normalized.supplier?.address || saved.address || undefined,
          area: normalized.supplier?.area || saved.area || area,
          contactName: normalized.supplier?.contactName || saved.contactName || undefined,
          contactPhone: normalized.supplier?.contactPhone || saved.contactPhone || undefined,
          referencePrice: normalized.supplier?.referencePrice || saved.referencePrice || referencePrice,
          conditions: normalized.supplier?.conditions || saved.conditions || undefined
        }
      } as T;
    };
    const preparedHotels = hotels.filter(h => !isDraft || h.name.trim() || h.serviceId || h.agencySupplierId).map((h) => ({
      ...prepareSupplier(h, "HOTEL", h.pricePerNight, h.destination || destination),
      alternativeHotels: h.alternativeHotels?.map((a) => prepareSupplier(a, "HOTEL", a.price || a.pricePerNight || 0, h.destination || destination)),
    }));
    const preparedItinerary = itinerary.map((day) => ({
      ...day, meals: day.meals?.filter(m => !isDraft || m.serviceName?.trim() || m.serviceId || m.agencySupplierId).map((m) => ({
        ...prepareSupplier(m, "RESTAURANT", m.pricePerPerson || 0, day.destinationCity || destination),
        alternativeMeals: m.alternativeMeals?.map((a) => prepareSupplier(a, "RESTAURANT", a.price || 0, day.destinationCity || destination)),
      }))
    }));
    const validSource = (item: {
      serviceId?: string; isCustom?: boolean; supplierSource?: string;
      agencySupplierId?: number; supplier?: TourHotel["supplier"]
    }) => {
      if (item.supplierSource === "AGENCY_SUPPLIER" || item.isCustom || item.agencySupplierId)
        return !item.serviceId && !!item.supplier &&
          !!(item.supplier.address?.trim() || item.supplier.area?.trim()) &&
          Number(item.supplier.referencePrice) > 0;
      return !!item.serviceId && /^\d+$/.test(item.serviceId);
    };
    const invalidHotel = preparedHotels.flatMap((h) => [h, ...(h.alternativeHotels || [])])
      .find((h) => !h.name.trim() || !validSource(h));
    const invalidMeal = preparedItinerary.flatMap((d) => (d.meals || []).flatMap((m) => [
      { day: d.day, name: m.serviceName || "", option: m },
      ...(m.alternativeMeals || []).map((a) => ({ day: d.day, name: a.restaurantName, option: a })),
    ])).find((entry) => !entry.name.trim() || !validSource(entry.option));
    const finalTourCode =
      tourCode.trim() ||
      tour?.tourCode ||
      (isCustom ? `TC-${Date.now().toString().slice(-4)}` : "");
    const chosenThumbnail = images[thumbnailIndex] || images[0] || "";

    // Handle co-hosting quotes and dynamic revenue split calculation
    let updatedCoHosts = coHostsList;
    if (isCoHostedTour && updatedCoHosts.length > 0) {
      const totNet = updatedCoHosts.reduce(
        (s, c) =>
          s +
          (c.companyId === company.id
            ? myQuoteAdult
            : (c.quoteAdult ??
              c.quotePerGuest ??
              c.estimatedBudgetPerGuest ??
              0)),
        0,
      );
      updatedCoHosts = updatedCoHosts.map((ch) => {
        const q =
          ch.companyId === company.id
            ? myQuoteAdult
            : (ch.quoteAdult ??
              ch.quotePerGuest ??
              ch.estimatedBudgetPerGuest ??
              0);
        const pct =
          totNet > 0
            ? Math.round((q / totNet) * 100)
            : Math.round(100 / updatedCoHosts.length);
        if (ch.companyId === company.id) {
          return {
            ...ch,
            quotePerGuest: myQuoteAdult,
            quoteAdult: myQuoteAdult,
            quoteChild: myQuoteChild,
            quoteInfant: myQuoteInfant,
            quoteStatus: myQuoteStatus,
            quoteNote: myQuoteNote,
            quotedAt:
              myQuoteStatus === "submitted"
                ? ch.quotedAt || new Date().toISOString()
                : ch.quotedAt,
            revenueSharePercentage: pct,
          };
        }
        return {
          ...ch,
          quoteAdult:
            ch.quoteAdult ??
            ch.quotePerGuest ??
            ch.estimatedBudgetPerGuest ??
            0,
          quoteChild:
            ch.quoteChild ??
            Math.round((ch.quoteAdult ?? ch.quotePerGuest ?? 0) * 0.7),
          quoteInfant: ch.quoteInfant ?? 0,
          revenueSharePercentage: pct,
        };
      });
    }

    const highestTierPrice = priceTable.length > 0 ? Math.max(...priceTable.map((row) => row.price || 0)) : price;
    const finalTourPrice = isCoHostedTour && calculatedFinalPrice > 0 && !ownershipCollaboration
      ? calculatedFinalPrice
      : highestTierPrice;

    const withPendingOwnedText = (
      items: OwnedTextItem[],
      pending: string,
      prefix: string,
    ): OwnedTextItem[] => {
      const cleaned = items.filter((item) => item.text.trim().length > 0);
      const draft = pending.trim();
      if (!draft) return cleaned;
      return [
        ...cleaned,
        {
          id: `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          text: draft,
          agencyId: company.id,
        },
      ];
    };
    const resolvedHighlights = withPendingOwnedText(highlightItems, newHighlight, "hl");
    const resolvedInclusions = withPendingOwnedText(inclusionItems, newInclusion, "inc");
    const resolvedExclusions = withPendingOwnedText(exclusionItems, newExclusion, "exc");
    const resolvedRegulations = withPendingOwnedText(regulationItems, newRegulation, "pol");

    const tourData: Partial<Tour> = {
      planGuestCount: isCustom ? planGuestCount : undefined,
      tourCode: finalTourCode,
      name,
      destination,
      departureLocation,
      departureCity: departureLocation,
      provinceCodes,
      travelStyle: isCustom ? tour?.travelStyle ?? null : travelStyle || null,
      duration,
      numberOfDays,
      numberOfNights,
      price: finalTourPrice,
      image: chosenThumbnail,
      pendingTourImages: stagedImages.entries(images),
      images,
      ownedImages: (chosenThumbnail ? [chosenThumbnail, ...images.filter((u) => u !== chosenThumbnail)] : images)
        .filter(Boolean)
        .map((url, i) => ({
          url,
          id: imageOwners[url]?.id ?? `img-${i}`,
          agencyId: imageOwners[url]?.agencyId ?? company.id,
        })),
      operationPeriod,
      minGuests,
      maxGuests,
      description,
      highlights: resolvedHighlights.map((h) => h.text.trim()).filter(Boolean),
      ownedHighlights: resolvedHighlights,
      hotels: preparedHotels,
      itinerary: preparedItinerary,
      priceTable: priceTable,
      inclusions: resolvedInclusions.map((i) => i.text.trim()).filter(Boolean),
      exclusions: resolvedExclusions.map((e) => e.text.trim()).filter(Boolean),
      regulations: resolvedRegulations.map((r) => r.text.trim()).filter(Boolean),
      ownedInclusions: resolvedInclusions,
      ownedExclusions: resolvedExclusions,
      ownedRegulations: resolvedRegulations,
      companyNote,
      rating: tour?.rating ?? 4.8,
      companyId: tour?.companyId || company.id,
      companyName: tour?.companyName || company.name,
      companyLogo: tour?.companyLogo || company.logo,
      isCoHosted: isCoHostedTour,
      coHosts: updatedCoHosts,
      platformFeeRate: 0,
      pricingStatus: updatedCoHosts?.every(
        (ch) => ch.quoteStatus === "submitted",
      )
        ? "quoted"
        : "pending_partner_quote",
      status: isDraft ? "draft" : "completed",
      visibility: isCustom ? "hidden" : mode === "save" ? saveState.visibility : isDraft || mode === "complete_hidden" ? "hidden" : "public",
      is_request: isCustom,
      tourType: isCustom ? "custom_request" : tour?.tourType || "public",
      customRequestId: customRequest?.id || tour?.customRequestId,
      targetUserId: customRequest?.userId || tour?.targetUserId,
      targetCustomerName:
        isCustom ? customCustomer : tour?.targetCustomerName,
      targetCustomerPhone:
        customRequest?.customerPhone || customRequest?.contactPhone || tour?.targetCustomerPhone,
      targetCustomerEmail:
        customRequest?.customerEmail || customRequest?.contactEmail || tour?.targetCustomerEmail,
      version: tour?.version,
      revision: tour?.revision,
      createNewVersion: isCustom && createNewVersion,
      changeNote: (createNewVersion ? "Lưu với phiên bản mới" : isCustom ? "Cập nhật phiên bản tour" : "Cập nhật tour"),

    };

    const issues = validateTourForm(tourData, !isDraft);
    if (!isDraft && invalidHotel) issues.push({
      tab: "itinerary", message:
        `Khách sạn “${invalidHotel.name || "chưa có tên"}” chưa có dịch vụ hợp lệ. Chọn khách sạn trên sàn hoặc bổ sung địa chỉ/khu vực và giá tham khảo của nhà cung cấp riêng.`
    });
    if (!isDraft && invalidMeal) issues.push({
      tab: "itinerary", message:
        `Ngày ${invalidMeal.day}, nhà hàng “${invalidMeal.name || "chưa có tên"}” chưa có dịch vụ hợp lệ. Chọn nhà hàng trên sàn hoặc bổ sung địa chỉ/khu vực và giá tham khảo của nhà cung cấp riêng.`
    });
    setProvinceFieldError(!isDraft && !provinceCodes.length ? "Vui lòng chọn ít nhất một tỉnh/thành tour đi qua." : "");
    setSaveIssues(issues);
    if (issues.length) {
      setSaveError("Vui lòng kiểm tra các thông tin bên dưới trước khi lưu tour.");
      return;
    }
    setSaving(true);
    setSaveError("");
    try {
      await onSubmit(tourData);
      onBack();
    } catch (e) {
      setSaveError(e instanceof Error ? e.message : "Không thể lưu tour");
    } finally {
      setSaving(false);
    }
  };

  const chosenThumbnail = images[thumbnailIndex] || images[0] || "";
  const previewTour = customerTourPreview({
    ...tour,
    id: tour?.id || "preview-tour",
    tourCode: tourCode || suggestTourCode(destination, numberOfDays),
    name: name || "Chưa nhập tên tour",
    destination, provinceCodes, departureLocation, departureCity: departureLocation,
    duration, numberOfDays, numberOfNights, operationPeriod,
    image: chosenThumbnail, images, description,
    price: !ownershipCollaboration && isCoHostedTour ? calculatedFinalPrice : price,
    priceTable, minGuests, maxGuests,
    highlights: highlights.filter(h => h.trim()),
    hotels, itinerary,
    inclusions: inclusions.filter(item => item.trim()),
    exclusions: exclusions.filter(item => item.trim()),
    regulations: regulations.filter(item => item.trim()), companyNote,
    rating: tour?.rating || 0,
    companyId: tour?.companyId || company.id,
    companyName: tour?.companyName || company.name,
    companyLogo: tour?.companyLogo || company.logo,
    companyPhone: tour?.companyPhone || company.phone,
    companyEmail: tour?.companyEmail || company.email,
    coHosts: coHostsList,
    tourType: isCustom ? "custom_request" : "public",
    is_request: isCustom,
    customRequestId: customRequest?.id || tour?.customRequestId,
    targetCustomerName: customCustomer,
    version: tour?.version || 1,
  }, ownershipCollaboration ? company.id : undefined);

  return (
    <div className={props.customerMode ? "bg-slate-50 pb-6 space-y-6" : "bg-slate-50 min-h-screen pb-16 space-y-6 -m-6"}>
      <AlertDialog open={!!saveError} onOpenChange={open => { if (!open) { setSaveError(""); setSaveIssues([]); } }}>
        <AlertDialogContent className="max-h-[85vh] overflow-y-auto bg-white sm:max-w-xl">
          <AlertDialogHeader>
            <AlertDialogTitle className="flex items-center gap-2 text-amber-800">
              <AlertTriangle className="h-5 w-5 shrink-0" /> Chưa thể lưu thông tin tour
            </AlertDialogTitle>
            <AlertDialogDescription>
              {saveIssues.length ? "Một số thông tin còn thiếu hoặc chưa hợp lệ. Chọn mục bên dưới để chuyển đến phần cần sửa." : "Vui lòng kiểm tra thông báo bên dưới và thử lại."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          {saveIssues.length ? <ul className="space-y-2">
            {saveIssues.map((issue, index) => <li key={`${issue.tab}-${index}`}>
              <button type="button" className="w-full rounded-xl border border-amber-200 bg-amber-50 p-3 text-left hover:bg-amber-100 focus-visible:outline-2 focus-visible:outline-amber-600"
                onClick={() => { setActiveTab(issue.tab); setSaveError(""); setSaveIssues([]); }}>
                <span className="block text-xs font-semibold text-amber-900">{tourFormTabLabels[issue.tab]}</span>
                <span className="mt-1 block text-sm text-slate-700">{issue.message}</span>
              </button>
            </li>)}
          </ul> : <p role="alert" className="whitespace-pre-line rounded-xl border border-rose-200 bg-rose-50 p-3 text-sm text-rose-800">{tourSaveErrorMessage(saveError)}</p>}
          <AlertDialogFooter>
            <AlertDialogAction onClick={() => { if (saveIssues[0]) setActiveTab(saveIssues[0].tab); setSaveError(""); setSaveIssues([]); }}>
              {saveIssues.length ? "Đến mục cần sửa" : "Đã hiểu"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
      {props.customerMode ? <div className="border-b border-[#CBD5E1] bg-white p-5">
        <h2 className="font-bold text-[#075985]">Tùy chỉnh chỗ ở, chỗ ăn và lịch trình</h2>
        <p className="text-sm text-slate-600">Thay đổi trên bản sao của bạn. Agency sẽ xem yêu cầu, thiết kế lại và báo giá.</p>
      </div> : <>
        {/* Sticky Top Header Bar */}
        <div className="sticky top-0 z-30 bg-white/95 backdrop-blur-md border-b border-[#CBD5E1] px-6 py-3.5 flex flex-wrap items-center justify-between gap-3 shadow-2xs">
          <div className="flex min-w-0 flex-1 basis-96 items-center gap-4">
            <button
              type="button"
              onClick={onBack}
              className="flex shrink-0 items-center gap-2 whitespace-nowrap text-sm text-gray-600 hover:text-gray-900 font-medium px-3 py-1.5 rounded-lg hover:bg-gray-100 transition-colors"
            >
              <ArrowLeft className="w-4 h-4" />
              <span>Quay lại danh sách</span>
            </button>
            <div className="h-5 w-px bg-gray-200" />
            <div>
              <h1 className="text-base sm:text-lg font-bold text-gray-900 leading-tight flex items-center gap-2">
                <Package
                  className={`w-5 h-5 ${isCustom ? "text-[#F97316]" : "text-[#075985]"}`}
                />
                {isCustom
                  ? tour
                    ? `Chỉnh sửa Tour Theo Yêu Cầu: ${tour.name} (v${tour.version || 1})`
                    : "Thiết Kế Tour Riêng Theo Yêu Cầu Của Khách"
                  : tour
                    ? `Chỉnh sửa Tour: ${tour.name}`
                    : "Thiết kế & Tạo Tour Du lịch Mới"}
              </h1>
              <p className="text-xs text-gray-500">
                {isCustom
                  ? `Mã tour: ${tour?.tourCode || "TC-NEW"} · Khách hàng: ${customRequest?.customerName || customRequest?.contactName || tour?.targetCustomerName || "Khách đặt riêng"}`
                  : tour
                    ? `Mã tour: ${tourCode || suggestTourCode(destination, numberOfDays)} · Cập nhật thông tin chi tiết`
                    : "Cấu hình đầy đủ thông tin, hình ảnh, chỗ ở, chỗ ăn, lộ trình chi tiết và bảng giá"}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2.5">
            {isCustom && (
              <label className="flex flex-wrap items-center gap-2 text-xs font-medium text-slate-700">
                Phiên bản đang thiết kế
                <select aria-label="Phiên bản đang thiết kế" value={tour?.version || 1}
                  disabled={saving || switchingVersion || !props.onDesignVersionChange}
                  className="h-9 min-w-28 rounded-lg border border-slate-200 bg-slate-50 px-3 text-sm text-slate-900 outline-none focus:border-sky-600 focus:ring-2 focus:ring-sky-100 disabled:opacity-70"
                  onChange={async e => {
                    const version = Number(e.target.value);
                    if (!props.onDesignVersionChange || version === (tour?.version || 1)) return;
                    setSwitchingVersion(true);
                    try {
                      if (await confirmAction("Các thay đổi chưa lưu sẽ không được giữ lại. Bạn muốn mở phiên bản đã chọn?", { title: "Chuyển phiên bản thiết kế", confirmLabel: "Chuyển phiên bản" }))
                        await props.onDesignVersionChange(version);
                    } finally { setSwitchingVersion(false); }
                  }}>
                  {[...new Set([...(props.designVersions || []), tour?.version || 1])].sort((a, b) => b - a).map(version => <option key={version} value={version}>Phiên bản v{version}</option>)}
                </select>
              </label>
            )}
            {switchingVersion && <span role="status" className="text-xs text-sky-700">Đang mở phiên bản…</span>}
            {isCustom && customRequest && (
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowCustomerRequestModal(true)}
                className="border-sky-200 text-sky-800 hover:bg-sky-50 gap-1.5"
              >
                <Eye className="w-4 h-4" />
                Xem yêu cầu khách hàng
              </Button>
            )}
            {isCustom && isLeadCompany && props.onManageCoHosts && (
              <Button
                type="button"
                variant="outline"
                onClick={props.onManageCoHosts}
                className="border-teal-200 text-teal-800 hover:bg-teal-50 gap-1.5"
              >
                <Handshake className="w-4 h-4 text-teal-700" />
                Mời đối tác
              </Button>
            )}
            <Button
              type="button"
              variant="outline"
              onClick={onBack}
              className="text-gray-600"
            >
              Hủy bỏ
            </Button>
            <Button type="button" disabled={saving || switchingVersion} onClick={() => handleSubmit(isCustom ? "draft" : "save")}
              className="bg-[#075985] hover:bg-sky-800 text-white font-semibold">
              {saving ? "Đang lưu…" : "Lưu"}
            </Button>
            {isCustom && isLeadCompany && tour && (props.allowNewVersion || tour.id !== "0") && (
              <Button type="button" variant="outline" disabled={saving || switchingVersion || !name.trim() || !destination.trim()}
                onClick={() => handleSubmit("draft", true)}>
                <Plus className="w-4 h-4 mr-1.5" />Lưu với phiên bản mới
              </Button>
            )}
          </div>
        </div>


      </>}
      {/* Sticky Tabs Bar */}
      <div className="bg-white border-y border-[#CBD5E1] px-6 shadow-2xs sticky top-[57px] z-20">
        <div className="flex overflow-x-auto gap-1">
          {[
            { id: "general", label: "1. Thông tin chung, Ảnh & Điểm đến" },
            {
              id: "itinerary",
              label: "2. Chỗ ở, Chỗ ăn & Lịch trình chi tiết",
            },
            { id: "pricing", label: "3. Bảng giá vé theo độ tuổi" },
            { id: "regulations", label: "4. Quy định & Chính sách" },
            { id: "preview", label: "5. Mô phỏng Tour hiển thị (Preview)" },
          ].filter((tab) => !props.customerMode || tab.id === "itinerary").map((tab) => (
            <button
              key={tab.id}
              type="button"
              onClick={() => setActiveTab(tab.id as TabType)}
              className={`py-3.5 px-4 text-xs sm:text-sm font-semibold border-b-2 whitespace-nowrap transition-colors flex items-center gap-1.5 ${activeTab === tab.id
                ? "border-[#075985] text-[#075985] bg-[#F0F9FF]/50"
                : "border-transparent text-gray-600 hover:text-gray-900 hover:bg-[#F0F9FF]"
                }`}
            >
              {tab.id === "preview" && (
                <Eye className="w-4 h-4 text-[#F97316]" />
              )}
              {tab.label}
            </button>
          ))}
        </div>
      </div>

      {/* Main Page Content */}
      <div className="w-full max-w-[1680px] mx-auto px-4 sm:px-6 lg:px-8 space-y-6">
        {/* TAB 1: THÔNG TIN CHUNG, HÌNH ẢNH & ĐIỂM NHẤN */}
        {activeTab === "general" && (
          <div className="space-y-6">
            {/* Partner Banner in Tab 1 */}
            {isCoHostedTour && !ownershipCollaboration && !isLeadCompany && (
              <div className="bg-[#F0F9FF] border border-[#F97316]/30 rounded-2xl p-3.5 flex items-center gap-3 text-xs text-purple-900 shadow-2xs">
                <Info className="w-5 h-5 text-[#F97316] flex-shrink-0" />
                <div>
                  <p className="font-bold">
                    Chế độ Đối tác Liên minh (Partner Mode):
                  </p>
                  <p className="text-[#EA580C] mt-0.5">
                    Thông tin chung của tour do Đơn vị Chủ trì (
                    <strong>{leadHost?.companyName || "Đơn vị chủ trì"}</strong>
                    ) quản lý. Bạn có thể xem thông tin tại đây, thiết kế các
                    ngày lịch trình do công ty bạn phụ trách tại{" "}
                    <strong>Tab 2</strong> và xác nhận báo giá chặng của mình
                    tại <strong>Tab 3</strong>.
                  </p>
                </div>
              </div>
            )}
            {/* UPLOAD MULTIPLE IMAGES & CHOOSE THUMBNAIL */}
            <div className="bg-[#F0F9FF]/60 border border-[#CBD5E1] rounded-2xl p-4.5 space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <Label className="text-sm font-bold text-blue-950 flex items-center gap-2">
                    <ImageIcon className="w-4 h-4 text-[#075985]" />
                    Hình ảnh của Tour (Tải lên từ máy tính &amp; Chọn Thumbnail)
                  </Label>
                  <p className="text-xs text-[#075985] mt-0.5">
                    {isGeneralLocked
                      ? "Bạn có thể tải thêm ảnh của công ty mình. Chỉ Đơn vị chủ trì được chọn Ảnh đại diện (Thumbnail)."
                      : <>Chọn ảnh từ máy tính. Nhấp vào ảnh để đặt làm <strong>Ảnh đại diện (Thumbnail)</strong> chính thức.</>}
                  </p>
                </div>
                <div>
                  <input
                    ref={fileInputRef}
                    type="file"
                    multiple
                    accept="image/*"
                    onChange={handleFileUpload}
                    className="hidden"
                    id="tour-file-uploader"
                  />
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    onClick={() => fileInputRef.current?.click()}
                    className="bg-white border-blue-300 text-[#075985] hover:bg-[#F0F9FF] text-xs gap-1.5 shadow-xs"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    Tải ảnh từ máy tính
                  </Button>
                </div>
              </div>

              {images.length === 0 && <p className="rounded-xl border border-dashed border-slate-300 bg-white p-5 text-center text-sm text-slate-500">Chưa có ảnh tour. Chọn ảnh từ máy tính để xem trước và đặt ảnh đại diện.</p>}
              {/* Thumbnails grid */}
              <div className="grid grid-cols-2 sm:grid-cols-4 md:grid-cols-5 gap-3 pt-2">
                {images.map((img, idx) => {
                  const isThumb = thumbnailIndex === idx;
                  const imgOwnerId = imageOwners[img]?.agencyId || defaultTextOwnerId;
                  const canDeleteImage = !isCoHostedTour || imgOwnerId === company.id;
                  return (
                    <div
                      key={idx}
                      onClick={() => !isGeneralLocked && setThumbnailIndex(idx)}
                      className={`relative rounded-2xl overflow-hidden border-2 ${isGeneralLocked ? "cursor-default" : "cursor-pointer"} transition-all aspect-video group shadow-xs ${isThumb
                        ? "border-[#075985] ring-2 ring-blue-500/50"
                        : isGeneralLocked ? "border-[#CBD5E1]" : "border-[#CBD5E1] hover:border-blue-400"
                        }`}
                    >
                      <img
                        src={img}
                        alt={`Tour photo ${idx + 1}`}
                        className="w-full h-full object-cover"
                      />
                      {isThumb && (
                        <div className="absolute top-1.5 left-1.5 bg-[#075985] text-white text-[10px] font-bold px-2 py-0.5 rounded-full flex items-center gap-1 shadow-md">
                          <Check className="w-3 h-3" />
                          Ảnh đại diện
                        </div>
                      )}
                      {isCoHostedTour && (
                        <div className="absolute bottom-1.5 left-1.5 inline-flex rounded-full shadow-md">
                          {renderOwnerLogo(imgOwnerId)}
                        </div>
                      )}
                      {!isThumb && !isGeneralLocked && (
                        <div className="absolute inset-0 bg-black/30 opacity-0 group-hover:opacity-100 flex items-center justify-center transition-opacity text-white text-[11px] font-medium">
                          Chọn làm Thumbnail
                        </div>
                      )}
                      {canDeleteImage && images.length > 0 && (
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            removeImage(idx);
                          }}
                          className="absolute top-1.5 right-1.5 p-1 bg-black/60 hover:bg-red-600 text-white rounded-full transition-colors"
                          title="Xóa ảnh"
                        >
                          <Trash2 className="w-3 h-3" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* Thông tin cơ bản */}
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
              <div className="sm:col-span-1">
                <Label className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                  <Tag className="w-3.5 h-3.5 text-[#075985]" />
                  Mã tour
                </Label>
                <Input
                  value={tourCode}
                  onChange={(e) => setTourCode(e.target.value)}
                  disabled={isGeneralLocked}
                  placeholder={suggestTourCode(destination, numberOfDays)}
                  className="mt-1 font-bold text-[#075985] uppercase"
                />
                <p className="text-[11px] text-gray-400 mt-1">
                  Để trống thì hệ thống tự tạo theo điểm đến và số ngày (VD: Đà Lạt 4 ngày 3 đêm → DL4N3D).
                </p>
              </div>

              <div className="sm:col-span-2">
                <Label className="text-xs font-semibold text-gray-700">
                  Tên tour <span className="text-red-500">*</span>
                </Label>
                <Input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  disabled={isGeneralLocked}
                  placeholder="VD: Khám Phá Đà Lạt – Xứ Sở Ngàn Hoa 3N2Đ"
                  className="mt-1 font-semibold"
                />
              </div>

              <div>
                <Label className="text-xs font-semibold text-gray-700">
                  Điểm đến chính <span className="text-red-500">*</span>
                </Label>
                <Input
                  value={destination}
                  onChange={(e) => setDestination(e.target.value)}
                  disabled={isGeneralLocked}
                  placeholder="VD: Đà Lạt"
                  className="mt-1"
                />
              </div>

              <div>
                <Label className="text-xs font-semibold text-gray-700">
                  Tỉnh/thành tour đi qua <span className="text-red-500">*</span>
                </Label>
                <div className="mt-1 space-y-1.5 relative">
                  {/* Các tỉnh/thành đã chọn hiển thị dạng tag */}
                  <div
                    className={`min-h-[38px] p-1.5 rounded-xl border ${isGeneralLocked ? "bg-slate-50" : "bg-white"} flex flex-wrap items-center gap-1.5 ${provinceFieldError
                      ? "border-red-500 ring-1 ring-red-500/30"
                      : "border-[#CBD5E1] focus-within:border-[#075985]"
                      }`}
                  >
                    {provinceCodes.map((code) => (
                      <span
                        key={code}
                        className="inline-flex items-center gap-1 px-2 py-0.5 rounded-lg text-xs font-semibold bg-[#E0F2FE] text-[#075985] border border-sky-200"
                      >
                        <MapPin className="w-3 h-3 text-[#075985]" />
                        <span>{getProvinceName(code)}</span>
                        {!isGeneralLocked && (
                          <button
                            type="button"
                            onClick={() => toggleProvinceCode(code)}
                            aria-label={`Bỏ chọn ${getProvinceName(code)}`}
                            className="text-[#075985]/70 hover:text-red-600 rounded-full p-0.5"
                          >
                            <X className="w-3 h-3" />
                          </button>
                        )}
                      </span>
                    ))}
                    {!isGeneralLocked && (
                      <>
                        <input
                          type="text"
                          value={provinceSearchQuery}
                          onFocus={() => setShowProvinceDropdown(true)}
                          onChange={(e) => {
                            setProvinceSearchQuery(e.target.value);
                            setShowProvinceDropdown(true);
                          }}
                          placeholder={
                            provinceCodes.length === 0
                              ? "Tìm & chọn tỉnh/thành (VD: Lâm Đồng, Khánh Hòa)..."
                              : "Thêm tỉnh/thành..."
                          }
                          aria-label="Tỉnh/thành tour đi qua"
                          className="flex-1 min-w-[140px] text-xs px-1.5 py-1 focus:outline-none bg-transparent"
                        />
                        <button
                          type="button"
                          onClick={() => setShowProvinceDropdown((v) => !v)}
                          aria-label="Mở danh sách tỉnh/thành"
                          className="p-1 text-gray-400 hover:text-[#075985]"
                        >
                          <ChevronDown className="w-3.5 h-3.5" />
                        </button>
                      </>
                    )}
                  </div>

                  {/* Dropdown danh mục chuẩn 63 tỉnh/thành */}
                  {!isGeneralLocked && showProvinceDropdown && (
                    <div className="absolute z-30 left-0 right-0 mt-1 max-h-60 overflow-y-auto bg-white border border-[#CBD5E1] rounded-xl shadow-lg p-1.5 space-y-0.5">
                      <div className="flex items-center justify-between px-2 py-1 border-b border-slate-100 text-[11px] text-slate-500">
                        <span>
                          Đã chọn <strong>{provinceCodes.length}</strong> tỉnh/thành
                        </span>
                        <button
                          type="button"
                          onClick={() => setShowProvinceDropdown(false)}
                          className="text-[#075985] font-semibold hover:underline"
                        >
                          Đóng
                        </button>
                      </div>
                      {searchVietnamProvinces(provinceSearchQuery).length ===
                        0 ? (
                        <div className="p-3 text-center text-xs text-slate-400">
                          Không tìm thấy tỉnh/thành phù hợp
                        </div>
                      ) : (
                        searchVietnamProvinces(provinceSearchQuery).map(
                          (prov) => {
                            const selected = provinceCodes.includes(prov.code);
                            return (
                              <button
                                key={prov.code}
                                type="button"
                                onClick={() => {
                                  toggleProvinceCode(prov.code);
                                  setProvinceSearchQuery("");
                                }}
                                className={`w-full flex items-center justify-between px-2.5 py-1.5 rounded-lg text-xs text-left transition-colors ${selected
                                  ? "bg-[#E0F2FE] text-[#075985] font-bold"
                                  : "hover:bg-slate-50 text-slate-700"
                                  }`}
                              >
                                <div className="flex items-center gap-2">
                                  <span>{prov.name}</span>
                                  <span className="text-[10px] text-slate-400 font-mono">
                                    ({prov.code})
                                  </span>
                                </div>
                                <div className="flex items-center gap-1.5">
                                  <span className="text-[10px] px-1.5 py-0.5 rounded bg-slate-100 text-slate-500">
                                    {prov.region}
                                  </span>
                                  {selected && (
                                    <Check className="w-3.5 h-3.5 text-[#075985]" />
                                  )}
                                </div>
                              </button>
                            );
                          },
                        )
                      )}
                    </div>
                  )}

                  {/* Gợi ý tỉnh/thành từ chuỗi điểm đến (người dùng phải bấm xác nhận, không tự gán ngầm) */}
                  {suggestedProvinces.length > 0 && (
                    <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                      <span className="text-[11px] text-amber-700 font-medium">
                        Gợi ý từ điểm đến (bấm để xác nhận):
                      </span>
                      {suggestedProvinces.map((prov) => (
                        <button
                          key={prov.code}
                          type="button"
                          onClick={() => toggleProvinceCode(prov.code)}
                          className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-amber-50 text-amber-800 border border-amber-300 hover:bg-amber-100 transition-colors"
                        >
                          <Plus className="w-3 h-3" />
                          <span>{prov.name}</span>
                        </button>
                      ))}
                    </div>
                  )}

                  <p className="text-[11px] text-gray-500">
                    Dùng để tìm tour theo địa bàn và gợi ý agency đồng tổ chức
                  </p>
                  {provinceFieldError && (
                    <p
                      role="alert"
                      className="text-[11px] font-semibold text-red-600 flex items-center gap-1"
                    >
                      <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                      <span>{provinceFieldError}</span>
                    </p>
                  )}
                </div>
              </div>

              <div>
                <Label className="text-xs font-semibold text-gray-700">
                  Thời gian (hiển thị)
                </Label>
                <Input
                  value={duration}
                  disabled
                  readOnly
                  placeholder="Tự động theo số ngày và số đêm"
                  className="mt-1 bg-slate-50 text-slate-700 cursor-not-allowed"
                />
              </div>

              {/* THỜI GIAN HOẠT ĐỘNG */}
              <div>
                <Label className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                  <Calendar className="w-3.5 h-3.5 text-[#075985]" />
                  Thời gian hoạt động / Mùa tour{" "}
                  <span className="text-red-500">*</span>
                </Label>
                <Input
                  value={operationPeriod}
                  onChange={(e) => setOperationPeriod(e.target.value)}
                  disabled={isGeneralLocked}
                  placeholder="VD: Quanh năm (Tháng 1 – Tháng 12)"
                  className="mt-1"
                />
              </div>

              {/* ĐIỂM KHỞI HÀNH */}
              <div>
                <Label className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                  <MapPin className="w-3.5 h-3.5 text-emerald-600" />
                  Điểm khởi hành <span className="text-red-500">*</span>
                </Label>
                <Input
                  value={departureLocation}
                  onChange={(e) => setDepartureLocation(e.target.value)}
                  disabled={isGeneralLocked}
                  placeholder="Nhập địa chỉ"
                  className="mt-1"
                />
              </div>

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <Label className="text-xs font-semibold text-gray-700">
                    Số ngày
                  </Label>
                  <Input
                    type="number"
                    min={1}
                    value={numberOfDays}
                    disabled={isGeneralLocked}
                    onChange={(e) =>
                      setNumberOfDays(Math.max(1, parseInt(e.target.value, 10) || 1))
                    }
                    className="mt-1"
                  />
                </div>
                <div>
                  <Label className="text-xs font-semibold text-gray-700">
                    Số đêm
                  </Label>
                  <Input
                    type="number"
                    min={0}
                    value={numberOfNights}
                    disabled={isGeneralLocked}
                    onChange={(e) =>
                      setNumberOfNights(Math.max(0, parseInt(e.target.value, 10) || 0))
                    }
                    className="mt-1"
                  />
                </div>
              </div>

              <div>
                <Label className="text-xs font-semibold text-gray-700">
                  Giá cơ bản / người lớn (VNĐ){" "}
                  <span className="text-red-500">*</span>
                </Label>
                <VietnameseMoneyInput
                  value={String(priceTable.length > 0 ? Math.max(...priceTable.map((row) => row.price || 0)) : price)}
                  disabled={true}
                  onValueChange={() => { }}
                  className="mt-1 h-9 w-full rounded-md border border-[#CBD5E1] bg-slate-50 px-3 font-bold text-[#075985] cursor-not-allowed"
                />
                <p className="mt-1 text-xs text-slate-500">
                  {ownershipCollaboration
                    ? "Nhập giá phần của bạn tại tab Bảng giá vé."
                    : "Tự động lấy mức giá cao nhất từ tab 3. Bảng giá vé theo độ tuổi."}
                </p>
              </div>

              <div>
                <Label className="text-xs font-semibold text-gray-700">
                  Số khách tối thiểu – tối đa
                </Label>
                <div className="grid grid-cols-2 gap-2 mt-1">
                  <Input
                    type="number"
                    min={1}
                    value={minGuests}
                    disabled={isGeneralLocked}
                    onChange={(e) =>
                      setMinGuests(Math.max(1, parseInt(e.target.value) || 1))
                    }
                    placeholder="Min"
                  />
                  <Input
                    type="number"
                    min={1}
                    value={maxGuests}
                    disabled={isGeneralLocked}
                    onChange={(e) =>
                      setMaxGuests(parseInt(e.target.value) || 20)
                    }
                    placeholder="Max"
                  />
                </div>
              </div>
            </div>

            {/* Highlights section */}
            <div className="border-t border-gray-100 pt-4 space-y-2">
              <div className="flex items-center justify-between gap-2">
                <Label className="text-xs font-semibold text-gray-900 flex items-center gap-1.5">
                  <Sparkles className="w-4 h-4 text-amber-500" />
                  Điểm nhấn nổi bật của Tour (ĐIỂM NỔI BẬT)
                </Label>
                {isCoHostedTour && (
                  <span className="text-[11px] font-medium text-slate-500">
                    Ai tạo mục nào thì người đó được sửa/xóa
                  </span>
                )}
              </div>
              <div className="space-y-1.5">
                {highlightItems.map((hl, idx) => {
                  const canEditItem = !isCoHostedTour || !hl.agencyId || hl.agencyId === company.id;
                  return (
                    <div key={hl.id || idx} className="flex items-center gap-2">
                      {isCoHostedTour && renderOwnerLogo(hl.agencyId || defaultTextOwnerId)}
                      <Input
                        value={hl.text}
                        disabled={!canEditItem}
                        onChange={(e) => {
                          const updated = [...highlightItems];
                          updated[idx] = { ...hl, text: e.target.value };
                          setHighlightItems(updated);
                        }}
                        className="text-xs"
                      />
                      {canEditItem && (
                        <button
                          type="button"
                          onClick={() =>
                            setHighlightItems(highlightItems.filter((_, i) => i !== idx))
                          }
                          className="p-1.5 text-gray-400 hover:text-red-600 rounded"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex gap-2 pt-1">
                <Input
                  value={newHighlight}
                  onChange={(e) => setNewHighlight(e.target.value)}
                  placeholder="Thêm điểm nhấn mới..."
                  className="text-xs"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newHighlight.trim()) {
                        setHighlightItems([...highlightItems, { id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: newHighlight.trim(), agencyId: company.id }]);
                        setNewHighlight("");
                      }
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() => {
                    if (newHighlight.trim()) {
                      setHighlightItems([...highlightItems, { id: `hl-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: newHighlight.trim(), agencyId: company.id }]);
                      setNewHighlight("");
                    }
                  }}
                >
                  Thêm
                </Button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 2: CHỖ Ở, CHỖ ĂN & LỊCH TRÌNH CHI TIẾT (CHUẨN XÁC 100% NHƯ THONGTINTOUR.PNG) */}
        {activeTab === "itinerary" && (
          <div className="space-y-7">
            {/* ===== 1. KHÁCH SẠN LƯU TRÚ ===== */}
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wide flex items-center gap-2">
                  <Building2 className="w-4 h-4 text-[#075985]" />
                  KHÁCH SẠN LƯU TRÚ ({hotels.length})
                </h3>
                <button
                  type="button"
                  onClick={addHotel}
                  className="flex items-center gap-1 px-2.5 py-1 text-xs rounded-lg border border-sky-300 bg-[#F0F9FF] text-[#075985] hover:bg-[#E0F2FE] font-medium transition-colors"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Thêm khách sạn
                </button>
              </div>

              {/* List of hotels for this tour (supports multiple hotels) */}
              <div className="space-y-2.5">
                {hotels.map((hotel, hIdx) => {
                  const isExpanded = expandedHotelId === hotel.id;
                  const isHotelLocked =
                    isCoHostedTour &&
                    Boolean(
                      hotel.createdByCompanyId &&
                      hotel.createdByCompanyId !== company.id,
                    );
                  const hotelOwnerName =
                    hotel.createdByCompanyName || "Công ty đối tác";

                  return (
                    <div
                      key={hotel.id || hIdx}
                      className={`border rounded-2xl overflow-hidden bg-white shadow-2xs ${isHotelLocked ? "border-amber-200" : "border-[#CBD5E1]"}`}
                    >
                      <div
                        role="button"
                        tabIndex={0}
                        aria-expanded={isExpanded}
                        onKeyDown={(event) => {
                          if (
                            event.target === event.currentTarget &&
                            (event.key === "Enter" || event.key === " ")
                          ) {
                            event.preventDefault();
                            setExpandedHotelId(
                              isExpanded ? null : hotel.id || `h-${hIdx}`,
                            );
                          }
                        }}
                        onClick={() =>
                          setExpandedHotelId(
                            isExpanded ? null : hotel.id || `h-${hIdx}`,
                          )
                        }
                        className={`w-full flex items-center justify-between px-4 py-3 transition-colors text-left ${isHotelLocked
                          ? "bg-amber-50/70 hover:bg-amber-100/60"
                          : "bg-[#F0F9FF]/80 hover:bg-[#E0F2FE]/70"
                          }`}
                      >
                        <div className="flex items-center gap-3">
                          <Building2
                            className={`w-5 h-5 flex-shrink-0 ${isHotelLocked ? "text-amber-700" : "text-[#075985]"}`}
                          />
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="text-sm font-bold text-gray-900">
                                {hotel.destination ||
                                  destination ||
                                  "Khu vực lưu trú"}
                              </p>
                              <span className="inline-flex items-center gap-1 text-[11px] font-semibold px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 border border-amber-200">
                                {hotel.stars || 4}{" "}
                                <Star className="w-3 h-3 fill-amber-400 text-amber-500" />
                              </span>
                              {isHotelLocked && (
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-200 text-amber-900 border border-amber-300 flex items-center gap-1 shadow-2xs">
                                  <Lock className="w-3 h-3 text-amber-700" /> Do{" "}
                                  {hotelOwnerName} thiết lập (Chỉ xem)
                                </span>
                              )}
                            </div>
                            <p className="text-xs text-gray-500">
                              {hotel.nights || 1} đêm •{" "}
                              {hotel.name || "Chưa nhập tên khách sạn"}
                            </p>
                          </div>
                        </div>
                        <div className="flex items-center gap-2">
                          {hotels.length > 1 &&
                            (isHotelLocked ? (
                              <span
                                className="p-1.5 text-gray-300 cursor-not-allowed"
                                title={`Không thể xóa khách sạn do ${hotelOwnerName} tạo`}
                              >
                                <Lock className="w-4 h-4" />
                              </span>
                            ) : (
                              <button
                                type="button"
                                onClick={(e) => {
                                  e.stopPropagation();
                                  removeHotel(hotel.id || "");
                                }}
                                className="p-1.5 text-gray-400 hover:text-red-600 rounded transition-colors"
                                title="Xóa khách sạn này"
                              >
                                <Trash2 className="w-4 h-4" />
                              </button>
                            ))}
                          {isExpanded ? (
                            <ChevronUp className="w-4 h-4 text-gray-400" />
                          ) : (
                            <ChevronDown className="w-4 h-4 text-gray-400" />
                          )}
                        </div>
                      </div>

                      {isExpanded && (
                        <div className="p-4 bg-white border-t border-gray-100 space-y-4">
                          {isHotelLocked && (
                            <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between">
                              <span className="flex items-center gap-1.5 font-medium">
                                <Lock className="w-3.5 h-3.5 text-amber-600" />
                                Khách sạn này do{" "}
                                <strong>{hotelOwnerName}</strong> phụ trách. Bạn
                                không có quyền chỉnh sửa.
                              </span>
                              <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-200 text-amber-900 border border-amber-300">
                                Chỉ xem
                              </span>
                            </div>
                          )}

                          {/* 1. HÀNG CẤU HÌNH THÔNG SỐ LƯU TRÚ (GỌN GÀNG) */}
                          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200">
                            <div>
                              <Label className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                                <MapPin className="w-3.5 h-3.5 text-[#075985]" />
                                Điểm đến / Khu vực lưu trú
                              </Label>
                              <Input
                                value={hotel.destination ?? ""}
                                disabled={isHotelLocked}
                                onChange={(e) =>
                                  updateHotel(hotel.id || "", {
                                    destination: e.target.value,
                                  })
                                }
                                placeholder="VD: Đà Lạt"
                                className={`mt-1 text-xs ${isHotelLocked ? "bg-gray-100 text-gray-500 cursor-not-allowed" : "bg-white"}`}
                              />
                            </div>
                            <div>
                              <Label className="text-xs font-semibold text-gray-700 flex items-center gap-1.5">
                                <Clock className="w-3.5 h-3.5 text-[#075985]" />
                                Số đêm lưu trú
                              </Label>
                              <Input
                                type="number"
                                min={1}
                                value={hotel.nights ?? 1}
                                disabled={isHotelLocked}
                                onChange={(e) =>
                                  updateHotel(hotel.id || "", {
                                    nights: parseInt(e.target.value) || 1,
                                  })
                                }
                                className={`mt-1 text-xs ${isHotelLocked ? "bg-gray-100 text-gray-500 cursor-not-allowed" : "bg-white"}`}
                              />
                            </div>
                          </div>

                          {/* 2. BỘ CHỌN KHÁCH SẠN ĐỐI TÁC NỀN TẢNG (CHỌN XONG TỰ ĐỘNG THÊM VÀO LIST THẺ) */}
                          {!isHotelLocked && (
                            <div className="bg-sky-50/80 border border-sky-200 rounded-xl p-3.5 space-y-2.5">
                              <div className="flex items-center justify-between flex-wrap gap-2">
                                <div className="flex items-center gap-2">
                                  <Sparkles className="w-4 h-4 text-amber-500" />
                                  <span className="text-xs font-bold text-sky-950">
                                    Thêm Khách sạn &amp; Resort Đối tác Nền tảng
                                    tại{" "}
                                    {hotel.destination ||
                                      destination ||
                                      "Điểm đến"}
                                    :
                                  </span>
                                </div>
                                <button
                                  type="button"
                                  onClick={() =>
                                    setShowCustomHotelForm(!showCustomHotelForm)
                                  }
                                  className="text-[11px] font-semibold text-sky-700 hover:text-sky-900 bg-white px-2.5 py-1 rounded-lg border border-sky-300 hover:border-sky-400 transition-colors shadow-2xs cursor-pointer"
                                >
                                  {showCustomHotelForm
                                    ? "Ẩn form tự nhập"
                                    : "+ Nhập khách sạn ngoài sàn"}
                                </button>
                              </div>

                              {/* Dropdown chọn khách sạn đối tác kèm lọc tỉnh/thành */}
                              <PartnerServiceSelect
                                services={mockServices.filter(
                                  (s) => s.category === "hotel" && s.status === "approved",
                                )}
                                initialDest={hotel.destination || destination || ""}
                                placeholder="-- Click chọn khách sạn đối tác để thêm vào danh sách thẻ bên dưới --"
                                selectClass="border-sky-300 focus:ring-[#075985]"
                                formatLabel={(serv) =>
                                  `${serv.name} — ${serv.stars || 4} sao — ${
                                    serv.priceFrom && serv.priceTo
                                      ? `${formatVND(serv.priceFrom)} - ${formatVND(serv.priceTo)}/đêm (${formatVND(getHotelRefPricePerPerson(serv))}/đêm/người)`
                                      : `${formatVND(serv.pricePerPerson || serv.price)}/đêm (${formatVND(getHotelRefPricePerPerson(serv))}/đêm/người)`
                                  }`
                                }
                                onSelect={(foundServ) =>
                                  handleAddHotelFromService(hotel.id || "", foundServ)
                                }
                              />

                              {/* Form thêm khách sạn ngoài sàn */}
                              {showCustomHotelForm && (
                                <div className="p-3 bg-sky-50/60 rounded-xl border-2 border-sky-300 space-y-2.5 animate-in fade-in">
                                  {!props.customerMode && <select aria-label="Chọn khách sạn từ danh bạ agency" className="w-full rounded border p-2 text-xs" defaultValue=""
                                    onChange={(e) => { const supplier = savedHotels.find((s) => s.id === Number(e.target.value)); setSelectedHotelSupplierId(supplier?.id); if (supplier) setCustomHotelInputs({ name: supplier.name, address: supplier.address || "", stars: supplier.starRating || 3, price: supplier.referencePrice || 0, contactPhone: supplier.contactPhone || "", conditions: supplier.conditions || "" }); }}>
                                    <option value="">Chọn khách sạn đã lưu trong danh bạ...</option>
                                    {savedHotels.map((s) => (
                                      <option key={s.id} value={s.id}>
                                        {s.name} · {s.area || s.address}
                                        {s.starRating ? ` · ${s.starRating} sao` : ""}
                                        {s.referencePrice != null && s.referencePrice > 0 ? ` — ${formatVND(s.referencePrice)}/đêm` : ""}
                                      </option>
                                    ))}
                                  </select>}
                                  <div className="flex items-center gap-2">
                                    <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-200 text-sky-900 border border-sky-400">
                                      Nhà cung cấp của agency
                                    </span>
                                    <p className="text-[11px] font-bold text-sky-950">
                                      Nhập thông tin khách sạn ngoài hệ thống
                                      TripOps:
                                    </p>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                    <div className="sm:col-span-5">
                                      <Input
                                        placeholder="Tên khách sạn / Resort..."
                                        value={customHotelInputs.name}
                                        onChange={(e) =>
                                          setCustomHotelInputs({
                                            ...customHotelInputs,
                                            name: e.target.value,
                                          })
                                        }
                                        className="text-xs h-8 bg-white border-sky-300"
                                      />
                                    </div>
                                    <div className="sm:col-span-4">
                                      <Input
                                        placeholder="Địa chỉ..."
                                        value={customHotelInputs.address}
                                        onChange={(e) =>
                                          setCustomHotelInputs({
                                            ...customHotelInputs,
                                            address: e.target.value,
                                          })
                                        }
                                        className="text-xs h-8 bg-white border-sky-300"
                                      />
                                    </div>
                                    <div className="sm:col-span-3">
                                      <select
                                        value={customHotelInputs.stars}
                                        onChange={(e) =>
                                          setCustomHotelInputs({
                                            ...customHotelInputs,
                                            stars:
                                              parseInt(e.target.value) || 4,
                                          })
                                        }
                                        className="w-full h-8 px-2 rounded-lg border border-sky-300 bg-white text-xs font-medium text-gray-700"
                                      >
                                        <option value={3}>3 sao</option>
                                        <option value={4}>4 sao</option>
                                        <option value={5}>5 sao</option>
                                      </select>
                                    </div>
                                  </div>
                                  <div className="grid grid-cols-1 sm:grid-cols-3 gap-2">
                                    {!props.customerMode && <VietnameseMoneyInput placeholder="Giá tham khảo/đêm" value={String(customHotelInputs.price || 0)} onValueChange={(raw) => setCustomHotelInputs({ ...customHotelInputs, price: Number(raw) || 0 })} className="h-9 w-full rounded-md border border-input bg-white px-3 py-1 text-xs font-semibold text-gray-900 focus:outline-none focus:ring-2 focus:ring-sky-400" />}
                                    <Input placeholder="Điện thoại liên hệ" value={customHotelInputs.contactPhone} onChange={(e) => setCustomHotelInputs({ ...customHotelInputs, contactPhone: e.target.value })} />
                                    <Input placeholder="Điều kiện tham khảo" value={customHotelInputs.conditions} onChange={(e) => setCustomHotelInputs({ ...customHotelInputs, conditions: e.target.value })} />
                                  </div>
                                  <p className="text-[11px] text-sky-900">Giá chỉ để tham khảo; agency cần tự xác nhận phòng và điều kiện với nhà cung cấp.</p>
                                  <div className="flex justify-end gap-2">
                                    {!props.customerMode && <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={saveHotelToDirectory} onChange={(e) => setSaveHotelToDirectory(e.target.checked)} /> Lưu vào danh bạ để dùng lại</label>}
                                    {!props.customerMode && selectedHotelSupplierId && <button type="button" className="text-xs text-sky-800 underline" onClick={async () => {
                                      try { const updated = await updateAgencySupplier(selectedHotelSupplierId, { type: "HOTEL", name: customHotelInputs.name.trim(), address: customHotelInputs.address.trim(), area: hotel.destination || destination, starRating: customHotelInputs.stars, referencePrice: customHotelInputs.price, contactPhone: customHotelInputs.contactPhone, conditions: customHotelInputs.conditions }); setSavedHotels((prev) => prev.map((s) => s.id === updated.id ? updated : s)); }
                                      catch (error) { setSaveError(error instanceof Error ? error.message : "Không thể cập nhật danh bạ"); }
                                    }}>Cập nhật danh bạ</button>}
                                    <button
                                      type="button"
                                      onClick={() =>
                                        setShowCustomHotelForm(false)
                                      }
                                      className="text-[11px] px-2.5 py-1 text-gray-500 hover:text-gray-800"
                                    >
                                      Hủy
                                    </button>
                                    <button
                                      type="button"
                                      onClick={async () => {
                                        if (!customHotelInputs.name.trim()) {
                                          toast.warning("Vui lòng nhập tên khách sạn!");
                                          return;
                                        }
                                        let saved: AgencySupplier | undefined;
                                        if (!props.customerMode && saveHotelToDirectory && !selectedHotelSupplierId) {
                                          try { saved = await createAgencySupplier({ type: "HOTEL", name: customHotelInputs.name.trim(), address: customHotelInputs.address.trim(), area: hotel.destination || destination, starRating: customHotelInputs.stars, referencePrice: customHotelInputs.price, contactPhone: customHotelInputs.contactPhone, conditions: customHotelInputs.conditions }); setSavedHotels((prev) => [...prev, saved!]); }
                                          catch (error) { setSaveError(error instanceof Error ? error.message : "Không thể lưu nhà cung cấp"); return; }
                                        }
                                        const fakeServ = {
                                          rating: 0,
                                          id: saved || selectedHotelSupplierId ? `agency-supplier-${saved?.id || selectedHotelSupplierId}` : `custom-hotel-${Date.now()}`,
                                          providerId: "external-provider",
                                          providerName: "Nhà cung cấp của agency",
                                          name: customHotelInputs.name.trim(),
                                          category: "hotel",
                                          stars: customHotelInputs.stars,
                                          location:
                                            customHotelInputs.address.trim() ||
                                            hotel.destination ||
                                            destination ||
                                            "Đà Lạt",
                                          price:
                                            customHotelInputs.price || (props.customerMode ? 0 : 1200000),
                                          pricePerPerson:
                                            customHotelInputs.price || (props.customerMode ? 0 : 1200000),
                                          status: "approved",
                                          image: "",
                                          isCustom: true,
                                          description: `Khách sạn tự do ngoài hệ thống: ${customHotelInputs.name.trim()}`,
                                          agencySupplierId: saved?.id || selectedHotelSupplierId,
                                          supplier: { address: customHotelInputs.address.trim(), area: hotel.destination || destination, referencePrice: customHotelInputs.price, contactPhone: customHotelInputs.contactPhone, conditions: customHotelInputs.conditions },
                                        } as Service;
                                        handleAddHotelFromService(
                                          hotel.id || "",
                                          fakeServ,
                                        );
                                        setCustomHotelInputs({
                                          name: "",
                                          stars: 4,
                                          address: "",
                                          price: props.customerMode ? 0 : 1200000,
                                          contactPhone: "",
                                          conditions: "",
                                        });
                                        setShowCustomHotelForm(false);
                                        setSaveHotelToDirectory(false);
                                        setSelectedHotelSupplierId(undefined);
                                      }}
                                      className="text-[11px] font-bold px-3 py-1 bg-sky-700 text-white rounded-lg hover:bg-sky-800 cursor-pointer shadow-2xs"
                                    >
                                      Thêm vào danh sách thẻ
                                    </button>
                                  </div>
                                </div>
                              )}
                            </div>
                          )}

                          {/* 3. THANH THAO TÁC HÀNG LOẠT (CHỌN NHIỀU THẺ ĐỂ XÓA NẾU THÊM NHẦM) */}
                          {(() => {
                            const hasStandard = Boolean(
                              hotel.name &&
                              hotel.name.trim().length > 0 &&
                              hotel.name !== "Khách sạn / Resort mới",
                            );
                            const altList = hotel.alternativeHotels || [];
                            const allCardKeys = [
                              ...(hasStandard ? ["standard"] : []),
                              ...altList.map((a) => a.id),
                            ];
                            const totalCards = allCardKeys.length;
                            const isAllSelected =
                              totalCards > 0 &&
                              selectedHotelKeys.length === totalCards;

                            return (
                              <div className="space-y-3 pt-2">
                                <div className="flex items-center justify-between flex-wrap gap-2 border-b border-gray-100 pb-2.5">
                                  <div className="flex items-center gap-2">
                                    <input
                                      type="checkbox"
                                      id={`select-all-hotels-${hotel.id}`}
                                      checked={isAllSelected}
                                      disabled={
                                        totalCards === 0 || isHotelLocked
                                      }
                                      onChange={() => {
                                        if (isAllSelected) {
                                          setSelectedHotelKeys([]);
                                        } else {
                                          setSelectedHotelKeys(allCardKeys);
                                        }
                                      }}
                                      className="w-4 h-4 rounded text-[#075985] border-gray-300 cursor-pointer"
                                    />
                                    <label
                                      htmlFor={`select-all-hotels-${hotel.id}`}
                                      className="text-xs font-bold text-gray-800 cursor-pointer select-none"
                                    >
                                      Danh sách thẻ khách sạn của tour (
                                      {totalCards})
                                    </label>
                                  </div>

                                  {/* Nút xóa hàng loạt nếu có thẻ được chọn */}
                                  {selectedHotelKeys.length > 0 &&
                                    !isHotelLocked && (
                                      <div className="flex items-center gap-2 animate-in fade-in">
                                        <span className="text-xs text-rose-700 font-semibold bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                                          Đã chọn {selectedHotelKeys.length} thẻ
                                        </span>
                                        <button
                                          type="button"
                                          onClick={() =>
                                            handleBulkDeleteHotels(
                                              hotel.id || "",
                                            )
                                          }
                                          className="text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 px-3 py-1 rounded-lg flex items-center gap-1 shadow-2xs transition-colors cursor-pointer"
                                        >
                                          <Trash2 className="w-3.5 h-3.5" />
                                          Xóa {selectedHotelKeys.length} khách
                                          sạn đã chọn
                                        </button>
                                      </div>
                                    )}
                                </div>

                                {/* 4. LƯỚI CÁC THẺ KHÁCH SẠN (GRID 2 CỘT) */}
                                {totalCards === 0 ? (
                                  <div className="p-6 border-2 border-dashed border-sky-200 rounded-2xl bg-sky-50/40 text-center space-y-1.5">
                                    <Building2 className="w-8 h-8 text-sky-400 mx-auto" />
                                    <p className="text-xs font-bold text-gray-700">
                                      Chưa có khách sạn nào được chọn cho tour
                                    </p>
                                    <p className="text-[11px] text-gray-500 max-w-md mx-auto">
                                      Vui lòng click chọn khách sạn từ menu
                                      dropdown đối tác phía trên để thêm thẻ chỗ
                                      ở vào tour.
                                    </p>
                                  </div>
                                ) : (
                                  <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4 items-stretch">
                                    <style>{`
                                      @keyframes tripops-card-flash {
                                        0% {
                                          transform: scale(1);
                                          box-shadow: 0 0 0 0 rgba(245, 158, 11, 0);
                                        }
                                        22% {
                                          transform: scale(1.024);
                                          box-shadow: 0 0 0 6px rgba(245, 158, 11, 0.48), 0 12px 28px -6px rgba(245, 158, 11, 0.38);
                                          background-color: #fef3c7;
                                          border-color: #f59e0b;
                                        }
                                        48% {
                                          transform: scale(0.996);
                                          box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.16);
                                        }
                                        72% {
                                          transform: scale(1.014);
                                          box-shadow: 0 0 0 5px rgba(14, 165, 233, 0.4), 0 10px 22px -4px rgba(14, 165, 233, 0.3);
                                          background-color: #e0f2fe;
                                          border-color: #0284c7;
                                        }
                                        100% {
                                          transform: scale(1);
                                          box-shadow: 0 0 0 0 rgba(14, 165, 233, 0);
                                        }
                                      }
                                      .tripops-card-flash-anim {
                                        animation: tripops-card-flash 1.4s cubic-bezier(0.22, 1, 0.36, 1);
                                        z-index: 10;
                                      }
                                    `}</style>
                                    {/* THẺ 1: KHÁCH SẠN TIÊU CHUẨN */}
                                    {hasStandard &&
                                      (() => {
                                        const isCardSelected =
                                          selectedHotelKeys.includes(
                                            "standard",
                                          );
                                        const isCustomHotel =
                                          isDirectoryOrCustomItem(hotel);
                                        const isJustAdded =
                                          recentlyAddedCardKey ===
                                          `hotel-${hotel.id}-standard`;
                                        const customRefPrice =
                                          hotel.pricePerNight ||
                                          Number(
                                            hotel.supplier?.referencePrice,
                                          ) ||
                                          0;
                                        const servObj = getServiceForCard(
                                          hotel.name,
                                          hotel.serviceId,
                                          hotel.image,
                                          hotel.stars,
                                          hotel.address,
                                          isCustomHotel,
                                          customRefPrice,
                                        );
                                        const thumbUrl = isCustomHotel
                                          ? ""
                                          : servObj.image || hotel.image || "";

                                        return (
                                          <div
                                            className={`rounded-xl border-2 transition-all p-3.5 flex flex-col justify-between gap-3 relative ${isJustAdded
                                              ? "tripops-card-flash-anim "
                                              : ""
                                              }${isCardSelected
                                                ? "border-[#075985] bg-sky-50/50 ring-2 ring-[#075985]/30 shadow-md"
                                                : isCustomHotel
                                                  ? "border-2 border-sky-400 bg-gradient-to-br from-sky-50/70 via-white to-sky-50/30 hover:border-sky-500 shadow-sm ring-1 ring-sky-200"
                                                  : "border-[#075985]/40 bg-white hover:border-[#075985] shadow-2xs"
                                              }`}
                                          >
                                            {/* Header thẻ: Checkbox & Badge tiêu chuẩn */}
                                            <div className="flex items-center justify-between gap-2">
                                              <div className="flex items-center gap-2">
                                                <input
                                                  type="checkbox"
                                                  checked={isCardSelected}
                                                  disabled={isHotelLocked}
                                                  onChange={() => {
                                                    setSelectedHotelKeys(
                                                      (prev) =>
                                                        isCardSelected
                                                          ? prev.filter(
                                                            (k) =>
                                                              k !==
                                                              "standard",
                                                          )
                                                          : [
                                                            ...prev,
                                                            "standard",
                                                          ],
                                                    );
                                                  }}
                                                  className="w-4 h-4 rounded text-[#075985] border-gray-300 cursor-pointer"
                                                />
                                                {isCustomHotel ? (
                                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300 flex items-center gap-1 shadow-2xs">
                                                    Khách sạn Tiêu chuẩn ({supplierTag(hotel)})
                                                  </span>
                                                ) : (
                                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#F0F9FF] text-[#075985] border border-[#075985]/30 flex items-center gap-1 shadow-2xs">
                                                    Khách sạn Tiêu chuẩn (Mặc
                                                    định)
                                                  </span>
                                                )}
                                              </div>
                                              <span className="text-[10px] text-emerald-800 font-bold bg-emerald-50 px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-200 shadow-2xs">
                                                <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                                Đang là Mặc định
                                              </span>
                                            </div>

                                            {/* Body thẻ */}
                                            <div className="flex gap-3">
                                              <div className="relative w-24 h-24 rounded-lg overflow-hidden flex-shrink-0 bg-gray-100 border border-gray-200">
                                                {isCustomHotel || !thumbUrl ? (
                                                  <div className="w-full h-full bg-gradient-to-br from-sky-100 via-sky-50 to-sky-200/80 flex flex-col items-center justify-center p-1.5 text-center select-none">
                                                    <div className="w-9 h-9 rounded-xl bg-white/90 border border-sky-200/80 shadow-2xs flex items-center justify-center text-sky-700 mb-1">
                                                      <Building2 className="w-5 h-5" />
                                                    </div>
                                                    <span className="text-[9px] font-bold text-sky-800 leading-none tracking-tight">
                                                      {supplierTag(hotel)}
                                                    </span>
                                                  </div>
                                                ) : (
                                                  <img
                                                    src={thumbUrl}
                                                    alt={hotel.name}
                                                    className="w-full h-full object-cover"
                                                  />
                                                )}
                                                {hotel.stars && (
                                                  <span className="absolute top-1 right-1 bg-black/70 backdrop-blur-xs text-amber-400 font-bold text-[10px] px-1.5 py-0.5 rounded flex items-center gap-0.5">
                                                    {hotel.stars} sao
                                                  </span>
                                                )}
                                              </div>
                                              <div className="flex-1 min-w-0">
                                                <span
                                                  className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded mb-1 truncate max-w-full ${isCustomHotel
                                                    ? "text-sky-700 bg-sky-100"
                                                    : "text-sky-700 bg-sky-100"
                                                    }`}
                                                >
                                                  {isCustomHotel
                                                    ? supplierLabel(hotel)
                                                    : hotel.providerName ||
                                                    servObj.providerName ||
                                                    "Tổ hợp Dịch vụ Du lịch Đối tác"}
                                                </span>
                                                <h5
                                                  className="font-bold text-gray-900 text-xs sm:text-sm line-clamp-1 leading-tight"
                                                  title={hotel.name}
                                                >
                                                  {hotel.name}
                                                </h5>
                                                <p
                                                  className="text-[11px] text-gray-500 flex items-center gap-1 mt-1 truncate"
                                                  title={
                                                    hotel.address ||
                                                    servObj.location
                                                  }
                                                >
                                                  <MapPin className="w-3 h-3 text-red-500 flex-shrink-0" />
                                                  {hotel.address ||
                                                    servObj.location ||
                                                    "Đà Lạt, Lâm Đồng"}
                                                </p>
                                                <p className="text-xs font-bold text-[#075985] mt-1">
                                                  {supplierKind(hotel) === "ai" && !(customRefPrice || hotel.pricePerNight) ? "Chưa có giá, cần nhập" : formatVND(
                                                    getHotelRefPricePerPerson(
                                                      servObj,
                                                      customRefPrice ||
                                                      hotel.pricePerNight,
                                                    ),
                                                  )}
                                                  <span className="text-[10px] font-normal text-gray-400">
                                                    {" "}
                                                    (giá tham khảo / đêm /
                                                    người)
                                                  </span>
                                                </p>
                                              </div>
                                            </div>

                                            {/* Footer thẻ: Nút Xem bài viết & Bản đồ + Nút Xóa */}
                                            <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  setViewingServiceModal(
                                                    servObj,
                                                  )
                                                }
                                                className="flex-1 py-1.5 px-2.5 rounded-lg border border-gray-200 hover:border-sky-300 bg-white hover:bg-sky-50 text-[11px] font-semibold text-gray-700 flex items-center justify-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
                                              >
                                                <FileText className="w-3.5 h-3.5 text-sky-600" />
                                                Xem bài viết &amp; Bản đồ
                                              </button>
                                              {!isHotelLocked && (
                                                <button
                                                  type="button"
                                                  onClick={() =>
                                                    handleRemoveSingleCard(
                                                      hotel.id || "",
                                                      "standard",
                                                    )
                                                  }
                                                  className="py-1.5 px-2.5 rounded-lg border border-rose-200 hover:border-rose-300 bg-rose-50 hover:bg-rose-100 text-[11px] font-semibold text-rose-700 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                                  title="Xóa khách sạn này khỏi tour"
                                                >
                                                  <Trash2 className="w-3.5 h-3.5" />
                                                  Xóa
                                                </button>
                                              )}
                                            </div>
                                          </div>
                                        );
                                      })()}

                                    {/* CÁC THẺ LỰA CHỌN THAY THẾ (ALTERNATIVE HOTELS - OPTIONS) */}
                                    {altList.map((alt, aIdx) => {
                                      const isCardSelected =
                                        selectedHotelKeys.includes(alt.id);
                                      const isCustomHotel =
                                        isDirectoryOrCustomItem(alt);
                                      const isJustAdded =
                                        recentlyAddedCardKey ===
                                        `hotel-${hotel.id}-${alt.id}`;
                                      const customAltPrice =
                                        alt.pricePerNight ||
                                        (alt as any).price ||
                                        Number(alt.supplier?.referencePrice) ||
                                        0;
                                      const servObj = getServiceForCard(
                                        alt.name,
                                        alt.serviceId,
                                        alt.image,
                                        alt.stars,
                                        alt.address,
                                        isCustomHotel,
                                        customAltPrice,
                                      );
                                      const thumbUrl = isCustomHotel
                                        ? ""
                                        : servObj.image || alt.image || "";

                                      return (
                                        <div
                                          key={alt.id || aIdx}
                                          className={`rounded-xl border-2 transition-all p-3.5 flex flex-col justify-between gap-3 relative ${isJustAdded
                                            ? "tripops-card-flash-anim "
                                            : ""
                                            }${isCardSelected
                                              ? "border-[#075985] bg-sky-50/50 ring-2 ring-[#075985]/30 shadow-md"
                                              : isCustomHotel
                                                ? "border-2 border-sky-400 bg-gradient-to-br from-sky-50/70 via-white to-sky-50/30 hover:border-sky-500 shadow-sm ring-1 ring-sky-200"
                                                : "border-slate-200 bg-white hover:border-[#075985]/50 shadow-2xs"
                                            }`}
                                        >
                                          {/* Header thẻ: Checkbox, Badge Option & Nút Đặt làm mặc định */}
                                          <div className="flex items-center justify-between gap-2">
                                            <div className="flex items-center gap-2">
                                              <input
                                                type="checkbox"
                                                checked={isCardSelected}
                                                disabled={isHotelLocked}
                                                onChange={() => {
                                                  setSelectedHotelKeys(
                                                    (prev) =>
                                                      isCardSelected
                                                        ? prev.filter(
                                                          (k) => k !== alt.id,
                                                        )
                                                        : [...prev, alt.id],
                                                  );
                                                }}
                                                className="w-4 h-4 rounded text-[#075985] border-gray-300 cursor-pointer"
                                              />
                                              <span
                                                className={`text-[10px] font-bold px-2 py-0.5 rounded-full border flex items-center gap-1 shadow-2xs ${isCustomHotel
                                                  ? "bg-sky-100 text-sky-900 border-sky-300"
                                                  : "bg-slate-100 text-slate-700 border-slate-300"
                                                  }`}
                                              >
                                                Phương án thay thế (Option{" "}
                                                {aIdx + 2})
                                              </span>
                                            </div>
                                            {!isHotelLocked && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleSetDefaultHotel(
                                                    hotel.id || "",
                                                    aIdx,
                                                  )
                                                }
                                                className="text-[10px] font-bold text-[#075985] hover:text-[#0C4A6E] bg-white hover:bg-[#F0F9FF] border border-[#075985]/40 px-2 py-0.5 rounded-full transition-colors flex items-center gap-1 shadow-2xs cursor-pointer"
                                                title="Đưa khách sạn này lên làm Mặc định tiêu chuẩn"
                                              >
                                                <Star className="w-3 h-3 text-[#075985]" />
                                                Đặt làm mặc định
                                              </button>
                                            )}
                                          </div>

                                          {/* Body thẻ */}
                                          <div className="flex gap-3">
                                            <div className="relative w-24 h-24 rounded-lg overflow-hidden flex-shrink-0 bg-gray-100 border border-gray-200">
                                              {isCustomHotel || !thumbUrl ? (
                                                <div className="w-full h-full bg-gradient-to-br from-sky-100 via-sky-50 to-sky-200/80 flex flex-col items-center justify-center p-1.5 text-center select-none">
                                                  <div className="w-9 h-9 rounded-xl bg-white/90 border border-sky-200/80 shadow-2xs flex items-center justify-center text-sky-700 mb-1">
                                                    <Building2 className="w-5 h-5" />
                                                  </div>
                                                  <span className="text-[9px] font-bold text-sky-800 leading-none tracking-tight">
                                                    {supplierTag(alt)}
                                                  </span>
                                                </div>
                                              ) : (
                                                <img
                                                  src={thumbUrl}
                                                  alt={alt.name}
                                                  className="w-full h-full object-cover"
                                                />
                                              )}
                                              {alt.stars && (
                                                <span className="absolute top-1 right-1 bg-black/70 backdrop-blur-xs text-amber-400 font-bold text-[10px] px-1.5 py-0.5 rounded flex items-center gap-0.5">
                                                  {alt.stars} sao
                                                </span>
                                              )}
                                            </div>
                                            <div className="flex-1 min-w-0">
                                              <span
                                                className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded mb-1 truncate max-w-full ${isCustomHotel
                                                  ? "text-sky-700 bg-sky-100"
                                                  : "text-sky-700 bg-sky-100"
                                                  }`}
                                              >
                                                {isCustomHotel
                                                  ? supplierLabel(alt)
                                                  : alt.providerName ||
                                                  servObj.providerName ||
                                                  "Tổ hợp Dịch vụ Du lịch Đối tác"}
                                              </span>
                                              <h5
                                                className="font-bold text-gray-900 text-xs sm:text-sm line-clamp-1 leading-tight"
                                                title={alt.name}
                                              >
                                                {alt.name}
                                              </h5>
                                              <p
                                                className="text-[11px] text-gray-500 flex items-center gap-1 mt-1 truncate"
                                                title={
                                                  alt.address ||
                                                  servObj.location
                                                }
                                              >
                                                <MapPin className="w-3 h-3 text-red-500 flex-shrink-0" />
                                                {alt.address ||
                                                  servObj.location ||
                                                  "Đà Lạt, Lâm Đồng"}
                                              </p>
                                              <p className="text-xs font-bold text-[#075985] mt-1">
                                                {supplierKind(alt) === "ai" && !(customAltPrice || alt.pricePerNight || (alt as any).price) ? "Chưa có giá, cần nhập" : formatVND(
                                                  getHotelRefPricePerPerson(
                                                    servObj,
                                                    customAltPrice ||
                                                    alt.pricePerNight ||
                                                    (alt as any).price,
                                                  ),
                                                )}
                                                <span className="text-[10px] font-normal text-gray-400">
                                                  {" "}
                                                  (giá tham khảo / đêm / người)
                                                </span>
                                              </p>
                                              {/* Ô nhập giá chênh lệch cho phép agency chỉnh sửa trực tiếp */}
                                              <div className="mt-2 pt-2 border-t border-dashed border-gray-200">
                                                <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                                                  <span className="text-[11px] font-semibold text-gray-700 flex-shrink-0">
                                                    Chênh lệch:
                                                  </span>
                                                  <VietnameseMoneyInput
                                                    signed
                                                    value={String(
                                                      alt.priceDifference ?? 0,
                                                    )}
                                                    disabled={isHotelLocked}
                                                    onValueChange={(raw) => {
                                                      const val =
                                                        parseInt(raw, 10) || 0;
                                                      updateAlternativeHotel(
                                                        hotel.id || "",
                                                        alt.id,
                                                        {
                                                          priceDifference: val,
                                                        },
                                                      );
                                                    }}
                                                    className="w-24 h-6 px-1.5 text-xs font-bold text-gray-900 border border-gray-300 rounded bg-white focus:outline-none focus:ring-1 focus:ring-[#075985] flex-shrink-0 tabular-nums"
                                                    placeholder="0"
                                                  />
                                                  <span className="text-[10px] text-gray-500 flex-shrink-0">
                                                    đ/khách
                                                  </span>
                                                  <span
                                                    className={`text-[10px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${(alt.priceDifference ||
                                                      0) > 0
                                                      ? "text-slate-700 bg-slate-100 border border-slate-300"
                                                      : (alt.priceDifference ||
                                                        0) < 0
                                                        ? "text-emerald-800 bg-emerald-100 border border-emerald-300"
                                                        : "text-gray-600 bg-gray-100"
                                                      }`}
                                                  >
                                                    {(alt.priceDifference ||
                                                      0) > 0
                                                      ? `Phụ thu +${formatVND(alt.priceDifference)}/khách`
                                                      : (alt.priceDifference ||
                                                        0) < 0
                                                        ? `Giảm ${formatVND(alt.priceDifference)}/khách`
                                                        : "0đ chênh lệch"}
                                                  </span>
                                                </div>
                                              </div>
                                            </div>
                                          </div>

                                          {/* Footer thẻ: Nút Xem bài viết & Bản đồ + Nút Xóa */}
                                          <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setViewingServiceModal(servObj)
                                              }
                                              className="flex-1 py-1.5 px-2.5 rounded-lg border border-gray-200 hover:border-sky-300 bg-white hover:bg-sky-50 text-[11px] font-semibold text-gray-700 flex items-center justify-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
                                            >
                                              <FileText className="w-3.5 h-3.5 text-sky-600" />
                                              Xem bài viết &amp; Bản đồ
                                            </button>
                                            {!isHotelLocked && (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  handleRemoveSingleCard(
                                                    hotel.id || "",
                                                    alt.id,
                                                  )
                                                }
                                                className="py-1.5 px-2.5 rounded-lg border border-rose-200 hover:border-rose-300 bg-rose-50 hover:bg-rose-100 text-[11px] font-semibold text-rose-700 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                                title="Xóa khách sạn này khỏi tour"
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
                                                Xóa
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      );
                                    })}
                                  </div>
                                )}
                              </div>
                            );
                          })()}
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            </div>

            {/* ===== 2. LỊCH TRÌNH CHI TIẾT & CHẾ ĐỘ ĂN UỐNG (THEO TỪNG NGÀY) ===== */}
            <div className="space-y-3">
              <div className="flex items-center justify-between flex-wrap gap-2">
                <div>
                  <h3 className="text-sm font-bold text-gray-900 uppercase tracking-wide flex items-center gap-2">
                    <MapPin className="w-4 h-4 text-[#F97316]" />
                    LỊCH TRÌNH CHI TIẾT &amp; CHẾ ĐỘ ĂN UỐNG (THEO TỪNG NGÀY)
                  </h3>
                  <p className="text-xs text-gray-500 mt-0.5">
                    Lộ trình các điểm tham quan và các bữa ăn (trưa/tối) theo
                    từng ngày. Bữa ăn nằm ngay dưới các điểm tham quan giúp theo
                    dõi và tùy chỉnh trực quan.
                  </p>
                </div>
                {!props.customerMode && (
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      onClick={downloadAttractionTemplate}
                      className="px-3 py-1.5 text-xs rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 font-medium flex items-center gap-1.5 shadow-2xs cursor-pointer"
                      title="Tải file mẫu Excel: Ngày, Giờ, Điểm tham quan"
                    >
                      <Download className="w-3.5 h-3.5" />
                      File mẫu Excel
                    </button>
                    <button
                      type="button"
                      onClick={() => attractionFileRef.current?.click()}
                      className="px-3 py-1.5 text-xs rounded-lg border border-emerald-600/40 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 font-medium flex items-center gap-1.5 shadow-2xs cursor-pointer"
                      title="Nhập điểm tham quan từ file Excel (thêm vào các ngày tương ứng)"
                    >
                      <FileSpreadsheet className="w-3.5 h-3.5" />
                      Nhập điểm tham quan từ Excel
                    </button>
                    <input
                      ref={attractionFileRef}
                      type="file"
                      accept=".xlsx,.xls,.csv"
                      className="hidden"
                      onChange={(event) => {
                        const file = event.target.files?.[0];
                        if (file) importAttractions(file);
                      }}
                    />
                  </div>
                )}
              </div>
              {attractionImportError && <NotificationMessage tone="error" message={attractionImportError} />}

              <div className="space-y-4">
                {itinerary.map((day, dIdx) => {
                  const dayOwnerId =
                    day.createdByCompanyId ||
                    (isCoHostedTour && leadHost?.companyId
                      ? leadHost.companyId
                      : company.id);
                  const dayOwnerName =
                    day.createdByCompanyName ||
                    coHostsList.find((c) => c.companyId === dayOwnerId)
                      ?.companyName ||
                    "Công ty đối tác";
                  const isDayCreatedByMe =
                    !isCoHostedTour || dayOwnerId === company.id;
                  const isDayLocked = !ownershipCollaboration && isCoHostedTour && !isDayCreatedByMe;

                  return (
                    <div
                      key={day.id || dIdx}
                      className={`rounded-2xl border overflow-hidden bg-white shadow-2xs ${isCoHostedTour && !isDayCreatedByMe ? "border-[#F97316]/30" : "border-[#CBD5E1]"}`}
                    >
                      {/* Day header identical to thongtintour.png */}
                      <div className="px-4 py-3 flex items-center justify-between bg-white border-b border-gray-100">
                        <div className="flex items-center gap-2.5">
                          <div className="w-7 h-7 bg-[#F97316] text-white rounded-full flex items-center justify-center text-xs font-bold flex-shrink-0">
                            {day.day}
                          </div>
                          <div>
                            <div className="flex items-center gap-2 flex-wrap">
                              <p className="font-bold text-gray-900 text-sm">
                                {day.title || "Chưa nhập tiêu đề"}
                              </p>

                            </div>

                          </div>
                        </div>

                        {itinerary.length > 1 &&
                          (isDayLocked ? (
                            <span
                              className="text-gray-300 p-1 flex items-center gap-1 text-[11px] cursor-not-allowed"
                              title={`Không thể xóa ngày do ${dayOwnerName} tạo`}
                            >
                              <Lock className="w-3.5 h-3.5" />
                            </span>
                          ) : (
                            <button
                              type="button"
                              onClick={() => removeDay(dIdx)}
                              className="text-gray-400 hover:text-red-600 p-1"
                              title="Xóa ngày này"
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          ))}
                      </div>

                      {/* Day content: Edit Title & Description */}
                      <div className="p-4 space-y-3">
                        <div>
                          <Label className="text-[11px] text-gray-600">
                            Tiêu đề ngày
                          </Label>
                          <Input
                            value={day.title}
                            disabled={isDayLocked}
                            onChange={(e) => {
                              const updated = [...itinerary];
                              updated[dIdx].title = e.target.value;
                              setItinerary(updated);
                            }}
                            placeholder="Nhập tiêu đề lịch trình, ví dụ: TP.HCM – Đà Lạt"
                            className={`text-xs mt-0.5 ${isDayLocked ? "bg-gray-100 text-gray-500 cursor-not-allowed border-[#CBD5E1]" : ""}`}
                          />
                        </div>

                        {/* Description box like thongtintour.png */}
                        <div className="bg-[#F0F9FF] p-3 rounded-lg border border-gray-100">
                          <Label className="text-[11px] font-semibold text-gray-600 block mb-1">
                            Mô tả lịch trình trong ngày
                          </Label>
                          <Textarea
                            value={day.description}
                            disabled={isDayLocked}
                            onChange={(e) => {
                              const updated = [...itinerary];
                              updated[dIdx].description = e.target.value;
                              setItinerary(updated);
                            }}
                            rows={2}
                            placeholder="Mô tả tóm tắt hoạt động trong ngày..."
                            className={`text-xs ${isDayLocked ? "bg-gray-100 text-gray-500 cursor-not-allowed border-[#CBD5E1]" : "bg-white"}`}
                          />
                        </div>

                        {/* GỢI Ý ĐIỂM THAM QUAN / CHECK-IN NỔI BẬT THEO ĐIỂM ĐẾN */}
                        {(() => {
                          // Ẩn khối "Gợi ý điểm check-in nổi bật" (đặt true để bật lại)
                          const SHOW_CHECKIN_SUGGESTIONS = false;
                          if (isCustom || !SHOW_CHECKIN_SUGGESTIONS) return null;
                          const destPreset = getSuggestionsByDestination(
                            destination || "Đà Lạt",
                          );
                          const suggestions = destPreset.attractions || [];
                          if (suggestions.length === 0) return null;

                          return (
                            <div className="p-3 bg-amber-50/70 border border-amber-200/90 rounded-xl space-y-2 mt-2">
                              <div className="flex items-center justify-between text-xs flex-wrap gap-1">
                                <span className="font-semibold text-amber-900 flex items-center gap-1.5">
                                  <Sparkles className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" />
                                  Gợi ý điểm check-in nổi bật tại{" "}
                                  {destPreset.destination} (Bấm để thêm vào
                                  ngày):
                                </span>
                                <span className="text-[11px] text-amber-700 flex items-center gap-1 font-medium">
                                  <Zap className="w-3 h-3 text-amber-600 flex-shrink-0" />{" "}
                                  Click thẻ để thêm không cần gõ phím
                                </span>
                              </div>
                              <div className="flex flex-wrap gap-1.5">
                                {suggestions.map((attr) => {
                                  const isAdded = (day.locations || []).some(
                                    (loc) =>
                                      loc.name?.toLowerCase().trim() ===
                                      attr.toLowerCase().trim() ||
                                      loc.name
                                        ?.toLowerCase()
                                        .includes(attr.toLowerCase()) ||
                                      attr
                                        .toLowerCase()
                                        .includes(
                                          loc.name?.toLowerCase() || "___",
                                        ),
                                  );

                                  return (
                                    <button
                                      key={attr}
                                      type="button"
                                      disabled={isAdded}
                                      onClick={() =>
                                        addLocationToDay(dIdx, attr)
                                      }
                                      className={`px-2.5 py-1 text-xs rounded-full border transition-all flex items-center gap-1 ${isAdded
                                        ? "bg-emerald-50 border-emerald-300 text-emerald-700 font-medium cursor-default opacity-80"
                                        : "bg-white border-amber-300 text-amber-900 hover:bg-amber-100 hover:border-amber-400 cursor-pointer shadow-2xs font-medium"
                                        }`}
                                      title={
                                        isAdded
                                          ? `"${attr}" đã có trong lịch trình Ngày ${day.day}`
                                          : `Thêm "${attr}" vào lịch trình Ngày ${day.day}`
                                      }
                                    >
                                      {isAdded ? (
                                        <Check className="w-3 h-3 text-emerald-600" />
                                      ) : (
                                        <Plus className="w-3 h-3 text-amber-600" />
                                      )}
                                      {attr}
                                    </button>
                                  );
                                })}
                              </div>
                            </div>
                          );
                        })()}

                        {/* UNIFIED DAY TIMELINE: ĐIỂM THAM QUAN & BỮA ĂN GỘP CHUNG THEO KHUNG GIỜ */}
                        <div className="space-y-3 pt-3 border-t border-gray-100">
                          {(() => {
                            const hasBreakfast = day.meals?.some(
                              (m) => m.type === "breakfast",
                            );
                            const hasLunch = day.meals?.some(
                              (m) => m.type === "lunch",
                            );
                            const hasDinner = day.meals?.some(
                              (m) => m.type === "dinner",
                            );

                            return (
                              <div className="flex items-center justify-between flex-wrap gap-2">
                                <div>
                                  <Label className="text-xs font-bold text-gray-800 uppercase tracking-wide flex items-center gap-1.5">
                                    <Clock className="w-3.5 h-3.5 text-[#F97316]" />
                                    Lịch trình chi tiết &amp; Bữa ăn trong ngày{" "}
                                    {day.day}
                                  </Label>
                                  <p className="text-[11px] text-gray-500">
                                    Sắp xếp các mốc lịch trình, điểm tham quan và bữa ăn
                                    theo thứ tự khung giờ trong ngày
                                  </p>
                                </div>

                                <div className="flex items-center gap-1.5 flex-wrap">
                                  <button
                                    type="button"
                                    onClick={() => handleSortDayByTime(dIdx)}
                                    className="px-2.5 py-1 text-xs rounded-lg border border-[#F97316]/40 bg-white text-[#EA580C] hover:bg-[#F97316]/10 font-semibold transition-colors flex items-center gap-1 shadow-2xs cursor-pointer"
                                    title="Tự động sắp xếp các điểm tham quan và bữa ăn theo thứ tự thời gian tăng dần"
                                  >
                                    <Sparkles className="w-3.5 h-3.5 text-[#F97316]" />
                                    Sắp xếp theo giờ
                                  </button>

                                  <button
                                    type="button"
                                    onClick={() => addLocationToDay(dIdx)}
                                    className="px-2.5 py-1 text-xs rounded-lg border border-[#075985]/30 bg-[#F0F9FF] text-[#075985] hover:bg-[#E0F2FE] font-medium transition-colors flex items-center gap-1 shadow-2xs cursor-pointer"
                                  >
                                    <Plus className="w-3 h-3" />Điểm tham quan
                                  </button>

                                  {/* + Bữa sáng (Disable nếu đã có) */}
                                  <button
                                    type="button"
                                    disabled={hasBreakfast}
                                    onClick={() =>
                                      addMealToDay(dIdx, "breakfast")
                                    }
                                    className={`px-2 py-1 text-xs rounded-lg border font-medium transition-colors flex items-center gap-1 shadow-2xs ${hasBreakfast
                                      ? "border-gray-200 bg-gray-100 text-gray-400 cursor-not-allowed opacity-60"
                                      : "border-[#075985]/30 bg-[#F0F9FF] text-[#075985] hover:bg-[#E0F2FE] cursor-pointer"
                                      }`}
                                    title={
                                      hasBreakfast
                                        ? `Ngày ${day.day} đã có bữa sáng (mỗi ngày tối đa 1 bữa sáng)`
                                        : "Thêm bữa sáng cho ngày"
                                    }
                                  >
                                    {hasBreakfast ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Plus className="w-3 h-3" />
                                    )}
                                    {hasBreakfast
                                      ? "Đã có bữa sáng"
                                      : "Bữa sáng"}
                                  </button>

                                  {/* + Bữa trưa (Disable nếu đã có) */}
                                  <button
                                    type="button"
                                    disabled={hasLunch}
                                    onClick={() => addMealToDay(dIdx, "lunch")}
                                    className={`px-2 py-1 text-xs rounded-lg border font-medium transition-colors flex items-center gap-1 shadow-2xs ${hasLunch
                                      ? "border-gray-200 bg-gray-100 text-gray-400 cursor-not-allowed opacity-60"
                                      : "border-[#075985]/30 bg-[#F0F9FF] text-[#075985] hover:bg-[#E0F2FE] cursor-pointer"
                                      }`}
                                    title={
                                      hasLunch
                                        ? `Ngày ${day.day} đã có bữa trưa (mỗi ngày tối đa 1 bữa trưa)`
                                        : "Thêm bữa trưa cho ngày"
                                    }
                                  >
                                    {hasLunch ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Plus className="w-3 h-3" />
                                    )}
                                    {hasLunch ? "Đã có bữa trưa" : "Bữa trưa"}
                                  </button>

                                  {/* + Bữa tối (Disable nếu đã có) */}
                                  <button
                                    type="button"
                                    disabled={hasDinner}
                                    onClick={() => addMealToDay(dIdx, "dinner")}
                                    className={`px-2 py-1 text-xs rounded-lg border font-medium transition-colors flex items-center gap-1 shadow-2xs ${hasDinner
                                      ? "border-gray-200 bg-gray-100 text-gray-400 cursor-not-allowed opacity-60"
                                      : "border-[#075985]/30 bg-[#F0F9FF] text-[#075985] hover:bg-[#E0F2FE] cursor-pointer"
                                      }`}
                                    title={
                                      hasDinner
                                        ? `Ngày ${day.day} đã có bữa tối (mỗi ngày tối đa 1 bữa tối)`
                                        : "Thêm bữa tối cho ngày"
                                    }
                                  >
                                    {hasDinner ? (
                                      <Check className="w-3 h-3 text-emerald-600" />
                                    ) : (
                                      <Plus className="w-3 h-3" />
                                    )}
                                    {hasDinner ? "Đã có bữa tối" : "Bữa tối"}
                                  </button>
                                </div>
                              </div>
                            );
                          })()}

                          <div className="relative pl-1 pt-1">
                            {/* Đường trục dọc timeline liên tục */}
                            <div className="absolute left-[95px] top-3 bottom-3 w-0.5 bg-gray-200" />

                            <div className="space-y-3">
                              {(() => {
                                type UnifiedItem =
                                  | {
                                    kind: "location";
                                    loc: (typeof day.locations)[0];
                                    lIdx: number;
                                    key: string;
                                    arrayOrder: number;
                                    minutes: number;
                                  }
                                  | {
                                    kind: "meal";
                                    meal: TourMeal;
                                    mIdx: number;
                                    key: string;
                                    arrayOrder: number;
                                    minutes: number;
                                  }
                                  | {
                                    kind: "schedule";
                                    event: NonNullable<typeof day.scheduleEvents>[0];
                                    eIdx: number;
                                    key: string;
                                    arrayOrder: number;
                                    minutes: number;
                                  };

                                const items: UnifiedItem[] = [
                                  ...(day.locations || []).map((loc, lIdx) => ({
                                    kind: "location" as const,
                                    key: `location:${loc.id || lIdx}`,
                                    loc,
                                    lIdx,
                                    arrayOrder: lIdx,
                                    minutes: parseTimeToMinutes(loc.time),
                                  })),
                                  ...(day.meals || []).map((meal, mIdx) => ({
                                    kind: "meal" as const,
                                    key: `meal:${meal.id || mIdx}`,
                                    meal,
                                    mIdx,
                                    arrayOrder: mIdx,
                                    minutes: parseTimeToMinutes(meal.time),
                                  })),
                                  ...(day.scheduleEvents || []).map((event, eIdx) => ({
                                    kind: "schedule" as const,
                                    key: `schedule:${event.id || eIdx}`,
                                    event,
                                    eIdx,
                                    arrayOrder: eIdx,
                                    minutes: parseTimeToMinutes(event.time),
                                  })),
                                ];

                                const ordered = orderTimeline(items, timelineOrders[day.id]);
                                items.splice(0, items.length, ...ordered);

                                if (items.length === 0) {
                                  return (
                                    <div className="p-4 border border-dashed border-[#CBD5E1] rounded-2xl text-center text-xs text-gray-400 bg-[#F0F9FF]/40">
                                      Chưa có điểm tham quan hoặc bữa ăn nào cho
                                      Ngày {day.day}. Bấm các nút ở trên để
                                      thêm.
                                    </div>
                                  );
                                }

                                return items.map((tItem, itemIdx) => {
                                  if (tItem.kind === "schedule") {
                                    const { event, eIdx } = tItem;
                                    const isLocked = isDayLocked || Boolean(isCoHostedTour && event.createdByCompanyId && event.createdByCompanyId !== company.id);
                                    return (
                                      <div key={tItem.key} className="relative flex items-center gap-2.5">
                                        <div className="w-[72px] flex-shrink-0">
                                          <TourTimeInput
                                            value={event.time}
                                            disabled={isLocked}
                                            onValueChange={value => {
                                              const updated = [...itinerary];
                                              updated[dIdx].scheduleEvents![eIdx] = { ...event, time: value };
                                              setItinerary(updated);
                                            }}
                                            onValueCommit={value => {
                                              const updated = [...itinerary];
                                              updated[dIdx].scheduleEvents![eIdx] = { ...event, time: value };
                                              setItinerary(updated);
                                              handleSortDayByTime(dIdx);
                                            }}
                                            placeholder="--:--"
                                            className="w-full h-8 text-xs font-bold text-center border-[#CBD5E1] rounded-xl px-1 bg-white text-gray-800"
                                            title="Giờ của mốc lịch trình"
                                          />
                                        </div>
                                        <div className="relative z-10 w-7 h-7 rounded-full bg-white border-2 border-slate-300 text-slate-500 flex items-center justify-center flex-shrink-0">
                                          <Clock className="w-3.5 h-3.5" />
                                        </div>
                                        <div className="flex-1 flex items-center gap-2 p-2.5 rounded-2xl border border-[#CBD5E1] bg-slate-50">
                                          <Input
                                            value={event.text}
                                            maxLength={500}
                                            disabled={isLocked}
                                            onChange={e => {
                                              const updated = [...itinerary];
                                              updated[dIdx].scheduleEvents![eIdx] = { ...event, text: e.target.value };
                                              setItinerary(updated);
                                            }}
                                            className="flex-1 min-w-0 text-xs border-none shadow-none bg-transparent p-0 h-auto"
                                            placeholder="Ví dụ: Tập trung tại điểm đón và lên xe"
                                          />
                                          <button type="button" disabled={isLocked || itemIdx === 0}
                                            onClick={() => moveTimelineItem(dIdx, itemIdx, itemIdx - 1, items)}
                                            className="p-1 text-gray-400 hover:text-[#F97316] disabled:opacity-20" title="Đổi thứ tự lên trên">
                                            <ArrowUp className="w-3.5 h-3.5" />
                                          </button>
                                          <button type="button" disabled={isLocked || itemIdx === items.length - 1}
                                            onClick={() => moveTimelineItem(dIdx, itemIdx, itemIdx + 1, items)}
                                            className="p-1 text-gray-400 hover:text-[#F97316] disabled:opacity-20" title="Đổi thứ tự xuống dưới">
                                            <ArrowDown className="w-3.5 h-3.5" />
                                          </button>
                                          <button type="button" disabled={isLocked}
                                            onClick={() => {
                                              const updated = [...itinerary];
                                              updated[dIdx].scheduleEvents = (day.scheduleEvents || []).filter((_, index) => index !== eIdx);
                                              setItinerary(updated);
                                            }}
                                            className="p-1 text-gray-400 hover:text-red-600 disabled:opacity-20" title="Xóa mốc lịch trình">
                                            <Trash2 className="w-3.5 h-3.5" />
                                          </button>
                                        </div>
                                      </div>
                                    );
                                  }
                                  if (tItem.kind === "location") {
                                    const { loc, lIdx } = tItem;
                                    const isBeingDragged =
                                      draggedLocation?.dayIdx === dIdx &&
                                      draggedLocation?.locIdx === lIdx;
                                    const isDropTarget =
                                      dragOverLocation?.dayIdx === dIdx &&
                                      dragOverLocation?.locIdx === lIdx;
                                    const locOwnerId =
                                      loc.createdByCompanyId ||
                                      (isCoHostedTour
                                        ? dayOwnerId
                                        : company.id);
                                    const isLocLocked = Boolean(
                                      isCoHostedTour &&
                                      locOwnerId &&
                                      locOwnerId !== company.id,
                                    );
                                    const locOwnerName =
                                      loc.createdByCompanyName ||
                                      (locOwnerId === company.id
                                        ? company.name
                                        : dayOwnerName);

                                    return (
                                      <div
                                        key={loc.id || `loc-${lIdx}`}
                                        draggable={!isLocLocked}
                                        onDragStart={(e) => {
                                          if (isLocLocked) return;
                                          e.dataTransfer.setData(
                                            "text/plain",
                                            `${dIdx}-${lIdx}`,
                                          );
                                          setDraggedLocation({
                                            dayIdx: dIdx,
                                            locIdx: lIdx,
                                          });
                                        }}
                                        onDragOver={(e) => {
                                          e.preventDefault();
                                          if (
                                            !isLocLocked &&
                                            draggedLocation?.dayIdx === dIdx &&
                                            dragOverLocation?.locIdx !== lIdx
                                          ) {
                                            setDragOverLocation({
                                              dayIdx: dIdx,
                                              locIdx: lIdx,
                                            });
                                          }
                                        }}
                                        onDrop={(e) => {
                                          e.preventDefault();
                                          if (
                                            !isLocLocked &&
                                            draggedLocation &&
                                            draggedLocation.dayIdx === dIdx &&
                                            draggedLocation.locIdx !== lIdx
                                          ) {
                                            moveLocation(
                                              dIdx,
                                              draggedLocation.locIdx,
                                              lIdx,
                                            );
                                          }
                                          setDraggedLocation(null);
                                          setDragOverLocation(null);
                                        }}
                                        onDragEnd={() => {
                                          setDraggedLocation(null);
                                          setDragOverLocation(null);
                                        }}
                                        className={`relative flex items-center gap-2.5 transition-all ${isDropTarget ? "scale-[1.01]" : ""
                                          }`}
                                      >
                                        {/* Time Input Pill */}
                                        <div className="w-[72px] flex-shrink-0">
                                          <TourTimeInput
                                            value={loc.time || ""}
                                            disabled={isLocLocked}
                                            onValueChange={value => updateLocationTime(dIdx, lIdx, value)}
                                            onValueCommit={value => { updateLocationTime(dIdx, lIdx, value); handleSortDayByTime(dIdx); }}
                                            placeholder="--:--"
                                            className="w-full h-8 text-xs font-bold text-center border-[#CBD5E1] rounded-xl px-1 bg-white text-gray-800 shadow-2xs focus:border-[#F97316] focus:ring-1 focus:ring-[#F97316]"
                                            title="Nhập giờ tham quan (VD: 08:30, 9h, 14:00)"
                                          />
                                        </div>

                                        {/* Dot icon */}
                                        <div className="relative z-10 w-7 h-7 rounded-full bg-white border-2 border-sky-400 flex items-center justify-center flex-shrink-0 shadow-2xs">
                                          <MapPin className="w-3.5 h-3.5 text-sky-500" />
                                        </div>

                                        {/* Location Card with Drag Handle & Swap Controls */}
                                        <div
                                          className={`flex-1 flex items-center justify-between p-2.5 rounded-2xl border bg-white transition-all ${isBeingDragged
                                            ? "border-dashed border-sky-400 bg-[#F0F9FF]/50 opacity-60"
                                            : isDropTarget
                                              ? "border-sky-500 bg-[#F0F9FF] ring-2 ring-sky-300"
                                              : isLocLocked
                                                ? "border-[#CBD5E1] bg-[#F0F9FF]/60 shadow-2xs"
                                                : "border-[#CBD5E1] hover:border-gray-300 shadow-2xs"
                                            }`}
                                        >
                                          {/* Drag Handle */}
                                          <div
                                            title={
                                              isLocLocked
                                                ? `Không thể di chuyển điểm do ${locOwnerName} quản lý`
                                                : "Kéo thả để sắp xếp thứ tự điểm tham quan"
                                            }
                                            className={`mr-2 p-0.5 flex-shrink-0 ${isLocLocked ? "text-gray-300 cursor-not-allowed" : "cursor-grab active:cursor-grabbing text-gray-400 hover:text-[#F97316]"}`}
                                          >
                                            <GripVertical className="w-4 h-4" />
                                          </div>

                                          {/* Location Name Input */}
                                          <div className="flex-1 min-w-0 space-y-1">
                                            <Input
                                              value={loc.name}
                                              disabled={isLocLocked}
                                              onChange={(e) => {
                                                const updated = [...itinerary];
                                                updated[dIdx].locations[
                                                  lIdx
                                                ].name = e.target.value;
                                                if (
                                                  !updated[dIdx].locations[lIdx]
                                                    .createdByCompanyId
                                                ) {
                                                  updated[dIdx].locations[
                                                    lIdx
                                                  ].createdByCompanyId =
                                                    company.id;
                                                  updated[dIdx].locations[
                                                    lIdx
                                                  ].createdByCompanyName =
                                                    company.name;
                                                }
                                                setItinerary(updated);
                                              }}
                                              placeholder="Tên điểm tham quan (VD: Hồ Xuân Hương)..."
                                              className={`text-xs font-medium border-none shadow-none focus-visible:ring-1 w-full min-w-[120px] p-0 h-auto ${isLocLocked ? "text-gray-500 cursor-not-allowed bg-transparent" : "text-gray-900"}`}
                                            />
                                            {(loc.createdByCompanyName ||
                                              (isCoHostedTour &&
                                                locOwnerName)) && (
                                                <p
                                                  title={isLocLocked ? locOwnerName : `${loc.createdByCompanyName || company.name} (Bạn)`}
                                                  className="flex items-center gap-1.5 text-xs text-slate-500"
                                                >
                                                  <span>Phụ trách dẫn chặng:</span>
                                                  {isLocLocked && (
                                                    <Lock className="w-3 h-3 text-amber-600" />
                                                  )}
                                                  {renderOwnerLogo(loc.createdByCompanyId, isLocLocked ? locOwnerName : loc.createdByCompanyName)}
                                                </p>
                                              )}
                                          </div>

                                          {/* Actions: Move Up, Move Down, Delete */}
                                          <div className="flex items-center gap-1 flex-shrink-0 ml-2">
                                            <button
                                              type="button"
                                              disabled={
                                                isLocLocked || itemIdx === 0
                                              }
                                              onClick={() =>
                                                moveTimelineItem(
                                                  dIdx,
                                                  itemIdx,
                                                  itemIdx - 1,
                                                  items,
                                                )
                                              }
                                              className="p-1 text-gray-400 hover:text-[#F97316] disabled:opacity-20 disabled:hover:text-gray-400 rounded transition-colors"
                                              title="Đổi thứ tự lên trên"
                                            >
                                              <ArrowUp className="w-3.5 h-3.5" />
                                            </button>
                                            <button
                                              type="button"
                                              disabled={
                                                isLocLocked ||
                                                itemIdx === items.length - 1
                                              }
                                              onClick={() =>
                                                moveTimelineItem(
                                                  dIdx,
                                                  itemIdx,
                                                  itemIdx + 1,
                                                  items,
                                                )
                                              }
                                              className="p-1 text-gray-400 hover:text-[#F97316] disabled:opacity-20 disabled:hover:text-gray-400 rounded transition-colors"
                                              title="Đổi thứ tự xuống dưới"
                                            >
                                              <ArrowDown className="w-3.5 h-3.5" />
                                            </button>
                                            {isLocLocked ? (
                                              <span
                                                title={`Không thể xóa điểm do ${locOwnerName} tạo`}
                                                className="p-1 text-gray-300 cursor-not-allowed"
                                              >
                                                <Lock className="w-3.5 h-3.5" />
                                              </span>
                                            ) : (
                                              <button
                                                type="button"
                                                onClick={() =>
                                                  removeLocationFromDay(
                                                    dIdx,
                                                    lIdx,
                                                  )
                                                }
                                                className="p-1 text-gray-400 hover:text-red-600 rounded transition-colors ml-0.5"
                                                title="Xóa điểm tham quan này"
                                              >
                                                <Trash2 className="w-3.5 h-3.5" />
                                              </button>
                                            )}
                                          </div>
                                        </div>
                                      </div>
                                    );
                                  } else {
                                    const { meal, mIdx } = tItem;
                                    const mealType = meal.type;
                                    const mealKey =
                                      meal.id ||
                                      `${day.id}-${mealType}-${mIdx}`;
                                    const isExpanded =
                                      expandedMealKey === mealKey;
                                    const mealLabel =
                                      mealType === "breakfast"
                                        ? "Ăn sáng"
                                        : mealType === "lunch"
                                          ? "Ăn trưa"
                                          : "Ăn tối";
                                    const altsCount = (
                                      meal.alternativeMeals || []
                                    ).length;
                                    const mealOwnerId =
                                      meal.createdByCompanyId ||
                                      (isCoHostedTour
                                        ? dayOwnerId
                                        : company.id);
                                    const isMealLocked = Boolean(
                                      isCoHostedTour &&
                                      mealOwnerId &&
                                      mealOwnerId !== company.id,
                                    );
                                    const mealOwnerName =
                                      meal.createdByCompanyName ||
                                      (mealOwnerId === company.id
                                        ? company.name
                                        : dayOwnerName);

                                    return (
                                      <div
                                        key={mealKey}
                                        className="relative flex items-start gap-2.5"
                                      >
                                        {/* Time Input Pill */}
                                        <div className="w-[72px] flex-shrink-0 pt-1.5">
                                          <TourTimeInput
                                            value={meal.time || ""}
                                            disabled={isMealLocked}
                                            onValueChange={value => updateMealTime(dIdx, mIdx, value)}
                                            onValueCommit={value => { updateMealTime(dIdx, mIdx, value); handleSortDayByTime(dIdx); }}
                                            placeholder="--:--"
                                            className="w-full h-8 text-xs font-bold text-center border-[#CBD5E1] rounded-xl px-1 bg-white text-gray-800 shadow-2xs focus:border-[#F97316] focus:ring-1 focus:ring-[#F97316]"
                                            title="Nhập giờ dùng bữa (VD: 07:30, 11:30, 18:30)"
                                          />
                                        </div>

                                        {/* Dot icon */}
                                        <div
                                          className={`relative z-10 w-7 h-7 mt-2 rounded-full bg-white border-2 flex items-center justify-center flex-shrink-0 shadow-2xs ${mealType === "breakfast"
                                            ? "border-amber-400 text-amber-600"
                                            : mealType === "lunch"
                                              ? "border-emerald-500 text-emerald-600"
                                              : "border-[#F97316] text-[#EA580C]"
                                            }`}
                                        >
                                          {mealType === "breakfast" ? (
                                            <Sun className="w-3.5 h-3.5" />
                                          ) : (
                                            <Utensils className="w-3.5 h-3.5 text-current" />
                                          )}
                                        </div>

                                        {/* Meal Card */}
                                        <div
                                          className={`flex-1 border rounded-2xl overflow-hidden bg-white shadow-2xs ${isMealLocked ? "border-amber-200" : "border-[#CBD5E1]"}`}
                                        >
                                          <div
                                            role="button"
                                            tabIndex={0}
                                            aria-expanded={isExpanded}
                                            onKeyDown={(event) => {
                                              if (
                                                event.target ===
                                                event.currentTarget &&
                                                (event.key === "Enter" ||
                                                  event.key === " ")
                                              ) {
                                                event.preventDefault();
                                                setExpandedMealKey(
                                                  isExpanded ? null : mealKey,
                                                );
                                              }
                                            }}
                                            onClick={() =>
                                              setExpandedMealKey(
                                                isExpanded ? null : mealKey,
                                              )
                                            }
                                            className={`w-full flex items-center justify-between px-3.5 py-2.5 transition-colors text-left ${isMealLocked
                                              ? "bg-amber-50/60 hover:bg-amber-100/50"
                                              : mealType === "breakfast"
                                                ? "bg-amber-50/50 hover:bg-amber-100/50"
                                                : mealType === "lunch"
                                                  ? "bg-emerald-50/50 hover:bg-emerald-100/50"
                                                  : "bg-[#F0F9FF]/50 hover:bg-[#F97316]/15/50"
                                              }`}
                                          >
                                            <div className="flex items-center gap-2.5 min-w-0">
                                              <div className="min-w-0">
                                                <div className="flex items-center gap-2 flex-wrap">
                                                  <span
                                                    className={`text-[10px] font-bold px-2 py-0.5 rounded uppercase tracking-wide border ${mealType === "breakfast"
                                                      ? "bg-amber-100 text-amber-800 border-amber-300"
                                                      : mealType === "lunch"
                                                        ? "bg-emerald-100 text-emerald-800 border-emerald-300"
                                                        : "bg-[#F97316]/15 text-[#EA580C] border-sky-300"
                                                      }`}
                                                  >
                                                    {mealLabel}
                                                  </span>
                                                  <p className="text-xs sm:text-sm font-semibold text-gray-900">
                                                    <span className="font-bold text-gray-900">
                                                      {meal.serviceName || "Chưa chọn nhà hàng"}
                                                    </span>
                                                  </p>
                                                </div>
                                                <p className="text-[11px] text-gray-500 mt-0.5 line-clamp-1">
                                                  {meal.serviceName ? `Tiêu chuẩn: ${meal.serviceName} (0đ chênh lệch)` : "Chọn dịch vụ cho bữa ăn bên dưới"}
                                                </p>
                                                {(meal.createdByCompanyName ||
                                                  (isCoHostedTour &&
                                                    mealOwnerName)) && (
                                                    <p
                                                      title={isMealLocked ? mealOwnerName : `${meal.createdByCompanyName || company.name} (Bạn)`}
                                                      className="mt-1 flex items-center gap-1.5 text-xs text-slate-500"
                                                    >
                                                      <span>Phụ trách dẫn chặng:</span>
                                                      {isMealLocked && (
                                                        <Lock className="w-3 h-3 text-amber-700" />
                                                      )}
                                                      {renderOwnerLogo(meal.createdByCompanyId, isMealLocked ? mealOwnerName : meal.createdByCompanyName)}
                                                    </p>
                                                  )}
                                              </div>
                                            </div>

                                            <div className="flex items-center gap-2 flex-shrink-0">
                                              <span className="text-[11px] text-gray-500 bg-white px-2 py-0.5 rounded border border-[#CBD5E1] font-medium">
                                                {meal.serviceName ? `${altsCount + 1} phương án ẩm thực` : "Chưa chọn dịch vụ"}
                                              </span>
                                              {/* Actions: Move Up, Move Down Bữa ăn */}
                                              <button
                                                type="button"
                                                disabled={
                                                  isMealLocked || itemIdx === 0
                                                }
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  moveTimelineItem(
                                                    dIdx,
                                                    itemIdx,
                                                    itemIdx - 1,
                                                    items,
                                                  );
                                                }}
                                                className="p-1 text-gray-400 hover:text-[#F97316] disabled:opacity-20 disabled:hover:text-gray-400 rounded transition-colors"
                                                title="Đổi thứ tự bữa ăn lên trên"
                                              >
                                                <ArrowUp className="w-3.5 h-3.5" />
                                              </button>
                                              <button
                                                type="button"
                                                disabled={
                                                  isMealLocked ||
                                                  itemIdx === items.length - 1
                                                }
                                                onClick={(e) => {
                                                  e.stopPropagation();
                                                  moveTimelineItem(
                                                    dIdx,
                                                    itemIdx,
                                                    itemIdx + 1,
                                                    items,
                                                  );
                                                }}
                                                className="p-1 text-gray-400 hover:text-[#F97316] disabled:opacity-20 disabled:hover:text-gray-400 rounded transition-colors"
                                                title="Đổi thứ tự bữa ăn xuống dưới"
                                              >
                                                <ArrowDown className="w-3.5 h-3.5" />
                                              </button>
                                              {isMealLocked ? (
                                                <span
                                                  className="p-1 text-gray-300 cursor-not-allowed"
                                                  title={`Không thể xóa bữa ăn do ${mealOwnerName} tạo`}
                                                >
                                                  <Lock className="w-3.5 h-3.5" />
                                                </span>
                                              ) : (
                                                <button
                                                  type="button"
                                                  onClick={(e) => {
                                                    e.stopPropagation();
                                                    removeMeal(dIdx, mIdx);
                                                  }}
                                                  className="p-1 text-gray-400 hover:text-red-600 rounded transition-colors"
                                                  title="Xóa bữa ăn này"
                                                >
                                                  <Trash2 className="w-3.5 h-3.5" />
                                                </button>
                                              )}
                                              {isExpanded ? (
                                                <ChevronUp className="w-4 h-4 text-gray-400" />
                                              ) : (
                                                <ChevronDown className="w-4 h-4 text-gray-400" />
                                              )}
                                            </div>
                                          </div>

                                          {/* Expanded Meal Config */}
                                          {isExpanded && (
                                            <div className="p-4 bg-white border-t border-gray-100 space-y-4">
                                              {isMealLocked && (
                                                <div className="p-2.5 rounded-lg bg-amber-50 border border-amber-200 text-xs text-amber-900 flex items-center justify-between">
                                                  <span className="flex items-center gap-1.5 font-medium">
                                                    <Lock className="w-3.5 h-3.5 text-amber-600 flex-shrink-0" />
                                                    Bữa ăn này do{" "}
                                                    <strong>
                                                      {mealOwnerName}
                                                    </strong>{" "}
                                                    phụ trách. Bạn không có
                                                    quyền chỉnh sửa thực đơn.
                                                  </span>
                                                  <span className="text-[10px] font-bold px-2 py-0.5 rounded bg-amber-200 text-amber-900 border border-amber-300">
                                                    Chỉ xem
                                                  </span>
                                                </div>
                                              )}

                                              {/* 1. BỘ CHỌN NHÀ HÀNG & QUÁN ĂN ĐỐI TÁC NỀN TẢNG (CHỌN XONG TỰ ĐỘNG THÊM VÀO LIST THẺ) */}
                                              {!isMealLocked && (
                                                <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3.5 space-y-2.5">
                                                  <div className="flex items-center justify-between flex-wrap gap-2">
                                                    <div className="flex items-center gap-2">
                                                      <Utensils className="w-4 h-4 text-emerald-600" />
                                                      <span className="text-xs font-bold text-emerald-950">
                                                        Thêm Quán ăn &amp; Nhà
                                                        hàng {mealLabel} tại{" "}
                                                        {day.destinationCity ||
                                                          destination ||
                                                          "Điểm đến"}
                                                        :
                                                      </span>
                                                    </div>
                                                    <button
                                                      type="button"
                                                      onClick={() => {
                                                        setShowCustomMealForm(
                                                          (prev) => ({
                                                            ...prev,
                                                            [mealKey]:
                                                              !prev[mealKey],
                                                          }),
                                                        );
                                                      }}
                                                      className="text-[11px] font-semibold text-emerald-800 hover:text-emerald-950 bg-white px-2.5 py-1 rounded-lg border border-emerald-300 hover:border-emerald-400 transition-colors shadow-2xs cursor-pointer"
                                                    >
                                                      {showCustomMealForm[
                                                        mealKey
                                                      ]
                                                        ? "Ẩn form tự nhập"
                                                        : "+ Nhập quán ăn ngoài sàn"}
                                                    </button>
                                                  </div>

                                                  {/* Dropdown chọn nhà hàng đối tác kèm lọc tỉnh/thành */}
                                                  <PartnerServiceSelect
                                                    services={mockServices.filter(
                                                      (s) =>
                                                        s.category === "fnb" &&
                                                        s.status === "approved" &&
                                                        (!s.mealType || s.mealType === meal.type),
                                                    )}
                                                    initialDest={day.destinationCity || destination || ""}
                                                    placeholder="-- Click chọn quán ăn / nhà hàng để thêm vào danh sách thẻ bên dưới --"
                                                    selectClass="border-emerald-300 focus:ring-[#075985]"
                                                    formatLabel={(serv) =>
                                                      `${serv.name} — ${serv.priceFrom && serv.priceTo
                                                        ? `${formatVND(serv.priceFrom)} - ${formatVND(serv.priceTo)}/suất (${formatVND(getMealRefPricePerPerson(serv))}/người)`
                                                        : `${formatVND(serv.pricePerPerson || serv.price)}/người`
                                                      }`
                                                    }
                                                    onSelect={(foundServ) =>
                                                      handleAddMealFromService(dIdx, mIdx, foundServ)
                                                    }
                                                  />

                                                  {/* Form thêm quán ăn ngoài sàn */}
                                                  {showCustomMealForm[
                                                    mealKey
                                                  ] && (
                                                      <div className="p-3 bg-sky-50/60 rounded-xl border-2 border-sky-300 space-y-2.5 animate-in fade-in">
                                                        {!props.customerMode && <select aria-label="Chọn nhà hàng từ danh bạ agency" className="w-full rounded border p-2 text-xs" defaultValue=""
                                                          onChange={(e) => { const supplier = savedRestaurants.find((s) => s.id === Number(e.target.value)); setSelectedMealSupplierIds((prev) => ({ ...prev, [mealKey]: supplier?.id || 0 })); if (supplier) setCustomMealInputs((prev) => ({ ...prev, [mealKey]: { restaurantName: supplier.name, description: supplier.conditions || "", price: supplier.referencePrice || 0, address: supplier.address || "", contactPhone: supplier.contactPhone || "" } })); }}>
                                                          <option value="">Chọn nhà hàng đã lưu trong danh bạ...</option>
                                                          {savedRestaurants.map((s) => (
                                                            <option key={s.id} value={s.id}>
                                                              {s.name} · {s.area || s.address}
                                                              {s.referencePrice != null && s.referencePrice > 0 ? ` — ${formatVND(s.referencePrice)}/suất` : ""}
                                                            </option>
                                                          ))}
                                                        </select>}
                                                        <div className="flex items-center gap-2">
                                                          <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-200 text-sky-900 border border-sky-400">
                                                            Nhà cung cấp của agency
                                                          </span>
                                                          <p className="text-[11px] font-bold text-sky-950">
                                                            Nhập thông tin quán ăn
                                                            ngoài hệ thống
                                                            TripOps:
                                                          </p>
                                                        </div>
                                                        <div className="grid grid-cols-1 sm:grid-cols-12 gap-2">
                                                          <div className="sm:col-span-5">
                                                            <Input
                                                              placeholder="Tên quán ăn / nhà hàng..."
                                                              value={
                                                                customMealInputs[
                                                                  mealKey
                                                                ]
                                                                  ?.restaurantName ||
                                                                ""
                                                              }
                                                              onChange={(e) => {
                                                                const val =
                                                                  e.target.value;
                                                                setCustomMealInputs(
                                                                  (prev) => ({
                                                                    ...prev,
                                                                    [mealKey]: {
                                                                      ...prev[
                                                                      mealKey
                                                                      ],
                                                                      restaurantName:
                                                                        val,
                                                                      description:
                                                                        prev[
                                                                          mealKey
                                                                        ]
                                                                          ?.description ||
                                                                        "",
                                                                      price:
                                                                        prev[
                                                                          mealKey
                                                                        ]
                                                                          ?.price ||
                                                                        150000,
                                                                    },
                                                                  }),
                                                                );
                                                              }}
                                                              className="text-xs h-8 bg-white border-sky-300"
                                                            />
                                                          </div>
                                                          <div className="sm:col-span-4">
                                                            <Input
                                                              placeholder="Mô tả thực đơn / Món đặc sản..."
                                                              value={
                                                                customMealInputs[
                                                                  mealKey
                                                                ]?.description ||
                                                                ""
                                                              }
                                                              onChange={(e) => {
                                                                const val =
                                                                  e.target.value;
                                                                setCustomMealInputs(
                                                                  (prev) => ({
                                                                    ...prev,
                                                                    [mealKey]: {
                                                                      ...prev[
                                                                      mealKey
                                                                      ],
                                                                      restaurantName:
                                                                        prev[
                                                                          mealKey
                                                                        ]
                                                                          ?.restaurantName ||
                                                                        "",
                                                                      description:
                                                                        val,
                                                                      price:
                                                                        prev[
                                                                          mealKey
                                                                        ]
                                                                          ?.price ||
                                                                        150000,
                                                                    },
                                                                  }),
                                                                );
                                                              }}
                                                              className="text-xs h-8 bg-white border-sky-300"
                                                            />
                                                          </div>
                                                          {!props.customerMode && <div className="sm:col-span-3">
                                                            <VietnameseMoneyInput
                                                              placeholder="Giá/người (VNĐ)"
                                                              value={String(
                                                                customMealInputs[
                                                                  mealKey
                                                                ]?.price ?? 150000,
                                                              )}
                                                              onValueChange={(raw) => {
                                                                const val =
                                                                  parseInt(
                                                                    raw,
                                                                    10,
                                                                  ) || 0;
                                                                setCustomMealInputs(
                                                                  (prev) => ({
                                                                    ...prev,
                                                                    [mealKey]: {
                                                                      ...prev[
                                                                      mealKey
                                                                      ],
                                                                      restaurantName:
                                                                        prev[
                                                                          mealKey
                                                                        ]
                                                                          ?.restaurantName ||
                                                                        "",
                                                                      description:
                                                                        prev[
                                                                          mealKey
                                                                        ]
                                                                          ?.description ||
                                                                        "",
                                                                      price: val,
                                                                    },
                                                                  }),
                                                                );
                                                              }}
                                                              className="w-full px-3 rounded-md border text-xs h-8 bg-white border-sky-300 font-semibold text-gray-900 focus:outline-none focus:ring-1 focus:ring-sky-500"
                                                            />
                                                          </div>}
                                                        </div>
                                                        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                                                          <Input placeholder="Địa chỉ nhà hàng" value={customMealInputs[mealKey]?.address || ""} onChange={(e) => setCustomMealInputs((prev) => ({ ...prev, [mealKey]: { ...prev[mealKey], address: e.target.value } }))} />
                                                          <Input placeholder="Điện thoại liên hệ" value={customMealInputs[mealKey]?.contactPhone || ""} onChange={(e) => setCustomMealInputs((prev) => ({ ...prev, [mealKey]: { ...prev[mealKey], contactPhone: e.target.value } }))} />
                                                        </div>
                                                        <p className="text-[11px] text-sky-900">Giá chỉ để tham khảo; agency cần tự xác nhận bàn và điều kiện với nhà cung cấp.</p>
                                                        <div className="flex justify-end gap-2">
                                                          {!props.customerMode && <label className="text-xs flex items-center gap-1"><input type="checkbox" checked={saveMealToDirectory} onChange={(e) => setSaveMealToDirectory(e.target.checked)} /> Lưu vào danh bạ để dùng lại</label>}
                                                          {!props.customerMode && selectedMealSupplierIds[mealKey] && <button type="button" className="text-xs text-sky-800 underline" onClick={async () => {
                                                            const input = customMealInputs[mealKey]; if (!input) return;
                                                            try { const updated = await updateAgencySupplier(selectedMealSupplierIds[mealKey], { type: "RESTAURANT", name: input.restaurantName.trim(), address: input.address, area: day.destinationCity || destination, referencePrice: input.price, contactPhone: input.contactPhone, conditions: input.description.trim() }); setSavedRestaurants((prev) => prev.map((s) => s.id === updated.id ? updated : s)); }
                                                            catch (error) { setSaveError(error instanceof Error ? error.message : "Không thể cập nhật danh bạ"); }
                                                          }}>Cập nhật danh bạ</button>}
                                                          <button
                                                            type="button"
                                                            onClick={() =>
                                                              setShowCustomMealForm(
                                                                (prev) => ({
                                                                  ...prev,
                                                                  [mealKey]: false,
                                                                }),
                                                              )
                                                            }
                                                            className="text-[11px] px-2.5 py-1 text-gray-500 hover:text-gray-800"
                                                          >
                                                            Hủy
                                                          </button>
                                                          <button
                                                            type="button"
                                                            onClick={async () => {
                                                              const input =
                                                                customMealInputs[
                                                                mealKey
                                                                ];
                                                              if (
                                                                !input ||
                                                                !input.restaurantName.trim()
                                                              ) {
                                                                toast.warning(
                                                                  "Vui lòng nhập tên nhà hàng!",
                                                                );
                                                                return;
                                                              }
                                                              let saved: AgencySupplier | undefined;
                                                              if (!props.customerMode && saveMealToDirectory && !selectedMealSupplierIds[mealKey]) {
                                                                try { saved = await createAgencySupplier({ type: "RESTAURANT", name: input.restaurantName.trim(), address: input.address, area: day.destinationCity || destination, referencePrice: input.price, conditions: input.description.trim(), contactPhone: input.contactPhone }); setSavedRestaurants((prev) => [...prev, saved!]); }
                                                                catch (error) { setSaveError(error instanceof Error ? error.message : "Không thể lưu nhà cung cấp"); return; }
                                                              }
                                                              const fakeServ =
                                                                {
                                                                  rating: 0,
                                                                  id: saved || selectedMealSupplierIds[mealKey] ? `agency-supplier-${saved?.id || selectedMealSupplierIds[mealKey]}` : `custom-fnb-${Date.now()}`,
                                                                  providerId:
                                                                    "external-provider",
                                                                  providerName:
                                                                    "Nhà cung cấp của agency",
                                                                  name: input.restaurantName.trim(),
                                                                  category: "fnb",
                                                                  price:
                                                                    input.price,
                                                                  pricePerPerson:
                                                                    input.price,
                                                                  location:
                                                                    day.destinationCity ||
                                                                    destination ||
                                                                    "Trung tâm",
                                                                  status:
                                                                    "approved",
                                                                  image: "",
                                                                  isCustom: true,
                                                                  description:
                                                                    input.description.trim() ||
                                                                    "Thực đơn món ngon tự chọn",
                                                                  agencySupplierId: saved?.id || selectedMealSupplierIds[mealKey] || undefined,
                                                                  supplier: { address: input.address, area: day.destinationCity || destination, referencePrice: input.price, conditions: input.description.trim(), contactPhone: input.contactPhone },
                                                                } as Service;
                                                              handleAddMealFromService(
                                                                dIdx,
                                                                mIdx,
                                                                fakeServ,
                                                              );
                                                              setShowCustomMealForm(
                                                                (prev) => ({
                                                                  ...prev,
                                                                  [mealKey]: false,
                                                                }),
                                                              );
                                                              setSaveMealToDirectory(false);
                                                              setSelectedMealSupplierIds((prev) => ({ ...prev, [mealKey]: 0 }));
                                                            }}
                                                            className="text-[11px] font-bold px-3 py-1 bg-sky-700 text-white rounded-lg hover:bg-sky-800 cursor-pointer shadow-2xs"
                                                          >
                                                            Thêm vào danh sách thẻ
                                                          </button>
                                                        </div>
                                                      </div>
                                                    )}
                                                </div>
                                              )}

                                              {/* 2. THANH THAO TÁC HÀNG LOẠT (CHỌN NHIỀU THẺ ĐỂ XÓA NẾU THÊM NHẦM) */}
                                              {(() => {
                                                const hasStandard = Boolean(
                                                  meal.serviceName &&
                                                  meal.serviceName.trim()
                                                    .length > 0 &&
                                                  meal.serviceName !==
                                                  "Nhà hàng theo tour",
                                                );
                                                const altList =
                                                  meal.alternativeMeals || [];
                                                const allCardKeys = [
                                                  ...(hasStandard
                                                    ? ["standard"]
                                                    : []),
                                                  ...altList.map((a) => a.id),
                                                ];
                                                const totalCards =
                                                  allCardKeys.length;
                                                const currentSelected =
                                                  selectedMealKeys[mealKey] ||
                                                  [];
                                                const isAllSelected =
                                                  totalCards > 0 &&
                                                  currentSelected.length ===
                                                  totalCards;

                                                return (
                                                  <div className="space-y-3 pt-2">
                                                    <div className="flex items-center justify-between flex-wrap gap-2 border-b border-gray-100 pb-2.5">
                                                      <div className="flex items-center gap-2">
                                                        <input
                                                          type="checkbox"
                                                          id={`select-all-meals-${mealKey}`}
                                                          checked={
                                                            isAllSelected
                                                          }
                                                          disabled={
                                                            totalCards === 0 ||
                                                            isMealLocked
                                                          }
                                                          onChange={() => {
                                                            if (isAllSelected) {
                                                              setSelectedMealKeys(
                                                                (prev) => ({
                                                                  ...prev,
                                                                  [mealKey]: [],
                                                                }),
                                                              );
                                                            } else {
                                                              setSelectedMealKeys(
                                                                (prev) => ({
                                                                  ...prev,
                                                                  [mealKey]:
                                                                    allCardKeys,
                                                                }),
                                                              );
                                                            }
                                                          }}
                                                          className="w-4 h-4 rounded text-[#075985] border-gray-300 cursor-pointer"
                                                        />
                                                        <label
                                                          htmlFor={`select-all-meals-${mealKey}`}
                                                          className="text-xs font-bold text-gray-800 cursor-pointer select-none"
                                                        >
                                                          Danh sách thẻ ẩm thực
                                                          cho {mealLabel} (
                                                          {totalCards})
                                                        </label>
                                                      </div>

                                                      {/* Nút xóa hàng loạt nếu có thẻ được chọn */}
                                                      {currentSelected.length >
                                                        0 &&
                                                        !isMealLocked && (
                                                          <div className="flex items-center gap-2 animate-in fade-in">
                                                            <span className="text-xs text-rose-700 font-semibold bg-rose-50 px-2 py-0.5 rounded border border-rose-200">
                                                              Đã chọn{" "}
                                                              {
                                                                currentSelected.length
                                                              }{" "}
                                                              thẻ
                                                            </span>
                                                            <button
                                                              type="button"
                                                              onClick={() =>
                                                                handleBulkDeleteMeals(
                                                                  dIdx,
                                                                  mIdx,
                                                                  mealKey,
                                                                )
                                                              }
                                                              className="text-xs font-bold text-white bg-rose-600 hover:bg-rose-700 px-3 py-1 rounded-lg flex items-center gap-1 shadow-2xs transition-colors cursor-pointer"
                                                            >
                                                              <Trash2 className="w-3.5 h-3.5" />
                                                              Xóa{" "}
                                                              {
                                                                currentSelected.length
                                                              }{" "}
                                                              nhà hàng đã chọn
                                                            </button>
                                                          </div>
                                                        )}
                                                    </div>

                                                    {/* 3. LƯỚI CÁC THẺ ẨM THỰC (GRID 2 CỘT) */}
                                                    {totalCards === 0 ? (
                                                      <div className="p-6 border-2 border-dashed border-emerald-200 rounded-2xl bg-emerald-50/40 text-center space-y-1.5">
                                                        <Utensils className="w-8 h-8 text-emerald-400 mx-auto" />
                                                        <p className="text-xs font-bold text-gray-700">
                                                          Chưa có nhà hàng nào
                                                          được chọn cho{" "}
                                                          {mealLabel}
                                                        </p>
                                                        <p className="text-[11px] text-gray-500 max-w-md mx-auto">
                                                          Vui lòng click chọn
                                                          quán ăn từ menu
                                                          dropdown phía trên để
                                                          thêm thẻ thực đơn vào
                                                          bữa ăn này.
                                                        </p>
                                                      </div>
                                                    ) : (
                                                      <div className="grid grid-cols-1 md:grid-cols-2 2xl:grid-cols-3 gap-4 items-stretch">
                                                        <style>{`
                                                          @keyframes tripops-card-flash {
                                                            0% {
                                                              transform: scale(1);
                                                              box-shadow: 0 0 0 0 rgba(245, 158, 11, 0);
                                                            }
                                                            22% {
                                                              transform: scale(1.024);
                                                              box-shadow: 0 0 0 6px rgba(245, 158, 11, 0.48), 0 12px 28px -6px rgba(245, 158, 11, 0.38);
                                                              background-color: #fef3c7;
                                                              border-color: #f59e0b;
                                                            }
                                                            48% {
                                                              transform: scale(0.996);
                                                              box-shadow: 0 0 0 2px rgba(245, 158, 11, 0.16);
                                                            }
                                                            72% {
                                                              transform: scale(1.014);
                                                              box-shadow: 0 0 0 5px rgba(14, 165, 233, 0.4), 0 10px 22px -4px rgba(14, 165, 233, 0.3);
                                                              background-color: #e0f2fe;
                                                              border-color: #0284c7;
                                                            }
                                                            100% {
                                                              transform: scale(1);
                                                              box-shadow: 0 0 0 0 rgba(14, 165, 233, 0);
                                                            }
                                                          }
                                                          .tripops-card-flash-anim {
                                                            animation: tripops-card-flash 1.4s cubic-bezier(0.22, 1, 0.36, 1);
                                                            z-index: 10;
                                                          }
                                                        `}</style>
                                                        {/* THẺ 1: THỰC ĐƠN TIÊU CHUẨN */}
                                                        {hasStandard &&
                                                          (() => {
                                                            const isCardSelected =
                                                              currentSelected.includes(
                                                                "standard",
                                                              );
                                                            const isCustomMeal =
                                                              isDirectoryOrCustomItem(
                                                                meal,
                                                              );
                                                            const isJustAdded =
                                                              recentlyAddedCardKey ===
                                                              `meal-${dIdx}-${mIdx}-standard`;
                                                            const customMealPrice =
                                                              meal.pricePerPerson ||
                                                              Number(
                                                                meal.supplier
                                                                  ?.referencePrice,
                                                              ) ||
                                                              0;
                                                            const servObj =
                                                              getServiceForMeal(
                                                                meal.serviceName,
                                                                meal.description,
                                                                meal.serviceId,
                                                                meal.image,
                                                                isCustomMeal,
                                                                customMealPrice,
                                                              );
                                                            const thumbUrl =
                                                              isCustomMeal
                                                                ? ""
                                                                : servObj.image ||
                                                                meal.image ||
                                                                "";

                                                            return (
                                                              <div
                                                                className={`rounded-xl border-2 transition-all p-3.5 flex flex-col justify-between gap-3 relative ${isJustAdded
                                                                  ? "tripops-card-flash-anim "
                                                                  : ""
                                                                  }${isCardSelected
                                                                    ? "border-[#075985] bg-sky-50/50 ring-2 ring-[#075985]/30 shadow-md"
                                                                    : isCustomMeal
                                                                      ? "border-2 border-sky-400 bg-gradient-to-br from-sky-50/70 via-white to-sky-50/30 hover:border-sky-500 shadow-sm ring-1 ring-sky-200"
                                                                      : "border-[#075985]/40 bg-white hover:border-[#075985] shadow-2xs"
                                                                  }`}
                                                              >
                                                                {/* Header thẻ */}
                                                                <div className="flex items-center justify-between gap-2">
                                                                  <div className="flex items-center gap-2">
                                                                    <input
                                                                      type="checkbox"
                                                                      checked={
                                                                        isCardSelected
                                                                      }
                                                                      disabled={
                                                                        isMealLocked
                                                                      }
                                                                      onChange={() => {
                                                                        setSelectedMealKeys(
                                                                          (
                                                                            prev,
                                                                          ) => {
                                                                            const cur =
                                                                              prev[
                                                                              mealKey
                                                                              ] ||
                                                                              [];
                                                                            return {
                                                                              ...prev,
                                                                              [mealKey]:
                                                                                isCardSelected
                                                                                  ? cur.filter(
                                                                                    (
                                                                                      k,
                                                                                    ) =>
                                                                                      k !==
                                                                                      "standard",
                                                                                  )
                                                                                  : [
                                                                                    ...cur,
                                                                                    "standard",
                                                                                  ],
                                                                            };
                                                                          },
                                                                        );
                                                                      }}
                                                                      className="w-4 h-4 rounded text-[#075985] border-gray-300 cursor-pointer"
                                                                    />
                                                                    {isCustomMeal ? (
                                                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-sky-100 text-sky-900 border border-sky-300 flex items-center gap-1 shadow-2xs">
                                                                        Thực đơn Tiêu chuẩn ({supplierTag(meal)})
                                                                      </span>
                                                                    ) : (
                                                                      <span className="text-[10px] font-bold px-2 py-0.5 rounded-full bg-[#F0F9FF] text-[#075985] border border-[#075985]/30 flex items-center gap-1 shadow-2xs">
                                                                        Thực
                                                                        đơn Tiêu
                                                                        chuẩn
                                                                        (Mặc
                                                                        định)
                                                                      </span>
                                                                    )}
                                                                  </div>
                                                                  <span className="text-[10px] text-emerald-800 font-bold bg-emerald-50 px-2 py-0.5 rounded-full flex items-center gap-1 border border-emerald-200 shadow-2xs">
                                                                    <CheckCircle2 className="w-3 h-3 text-emerald-600" />
                                                                    Đang là Mặc
                                                                    định
                                                                  </span>
                                                                </div>

                                                                {/* Body thẻ */}
                                                                <div className="flex gap-3">
                                                                  <div className="relative w-24 h-24 rounded-lg overflow-hidden flex-shrink-0 bg-gray-100 border border-gray-200">
                                                                    {isCustomMeal ||
                                                                      !thumbUrl ? (
                                                                      <div className="w-full h-full bg-gradient-to-br from-sky-100 via-sky-50 to-sky-200/80 flex flex-col items-center justify-center p-1.5 text-center select-none">
                                                                        <div className="w-9 h-9 rounded-xl bg-white/90 border border-sky-200/80 shadow-2xs flex items-center justify-center text-sky-700 mb-1">
                                                                          <Utensils className="w-5 h-5" />
                                                                        </div>
                                                                        <span className="text-[9px] font-bold text-sky-800 leading-none tracking-tight">
                                                                          {supplierTag(meal)}
                                                                        </span>
                                                                      </div>
                                                                    ) : (
                                                                      <img
                                                                        src={
                                                                          thumbUrl
                                                                        }
                                                                        alt={
                                                                          meal.serviceName
                                                                        }
                                                                        className="w-full h-full object-cover"
                                                                      />
                                                                    )}
                                                                  </div>
                                                                  <div className="flex-1 min-w-0">
                                                                    <span
                                                                      className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded mb-1 truncate max-w-full ${isCustomMeal
                                                                        ? "text-sky-700 bg-sky-100"
                                                                        : "text-[#075985] bg-[#F0F9FF]"
                                                                        }`}
                                                                    >
                                                                      {isCustomMeal
                                                                        ? supplierLabel(meal)
                                                                        : meal.providerName ||
                                                                        servObj.providerName ||
                                                                        "Tổ hợp Dịch vụ Du lịch Đối tác"}
                                                                    </span>
                                                                    <h5
                                                                      className="font-bold text-gray-900 text-xs sm:text-sm line-clamp-1 leading-tight"
                                                                      title={
                                                                        meal.serviceName
                                                                      }
                                                                    >
                                                                      {
                                                                        meal.serviceName
                                                                      }
                                                                    </h5>
                                                                    <p className="text-xs font-bold text-[#075985] mt-1">
                                                                      {supplierKind(meal) === "ai" && !(customMealPrice || meal.pricePerPerson) ? "Chưa có giá, cần nhập" : formatVND(
                                                                        getMealRefPricePerPerson(
                                                                          servObj,
                                                                          customMealPrice ||
                                                                          meal.pricePerPerson,
                                                                        ),
                                                                      )}
                                                                      <span className="text-[10px] font-normal text-gray-400">
                                                                        {" "}
                                                                        (giá
                                                                        tham
                                                                        khảo /
                                                                        người)
                                                                      </span>
                                                                    </p>
                                                                  </div>
                                                                </div>

                                                                {/* Footer thẻ: Nút Xem bài viết & Bản đồ + Nút Xóa */}
                                                                <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
                                                                  <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                      setViewingServiceModal(
                                                                        servObj,
                                                                      )
                                                                    }
                                                                    className="flex-1 py-1.5 px-2.5 rounded-lg border border-gray-200 hover:border-sky-300 bg-white hover:bg-sky-50 text-[11px] font-semibold text-gray-700 flex items-center justify-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
                                                                  >
                                                                    <FileText className="w-3.5 h-3.5 text-[#075985]" />
                                                                    Xem bài viết
                                                                    &amp; Bản đồ
                                                                  </button>
                                                                  {!isMealLocked && (
                                                                    <button
                                                                      type="button"
                                                                      onClick={() =>
                                                                        handleRemoveSingleMealCard(
                                                                          dIdx,
                                                                          mIdx,
                                                                          "standard",
                                                                        )
                                                                      }
                                                                      className="py-1.5 px-2.5 rounded-lg border border-rose-200 hover:border-rose-300 bg-rose-50 hover:bg-rose-100 text-[11px] font-semibold text-rose-700 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                                                      title="Xóa nhà hàng này khỏi bữa ăn"
                                                                    >
                                                                      <Trash2 className="w-3.5 h-3.5" />
                                                                      Xóa
                                                                    </button>
                                                                  )}
                                                                </div>
                                                              </div>
                                                            );
                                                          })()}

                                                        {/* CÁC THẺ LỰA CHỌN ĐỔI MÓN (ALTERNATIVE MEALS - OPTIONS) */}
                                                        {altList.map(
                                                          (alt, aIdx) => {
                                                            const isCardSelected =
                                                              currentSelected.includes(
                                                                alt.id,
                                                              );
                                                            const isCustomMeal =
                                                              isDirectoryOrCustomItem(
                                                                alt,
                                                              );
                                                            const isJustAdded =
                                                              recentlyAddedCardKey ===
                                                              `meal-${dIdx}-${mIdx}-${alt.id}`;
                                                            const customAltMealPrice =
                                                              alt.price ||
                                                              Number(
                                                                alt.supplier
                                                                  ?.referencePrice,
                                                              ) ||
                                                              0;
                                                            const servObj =
                                                              getServiceForMeal(
                                                                alt.restaurantName,
                                                                alt.description,
                                                                alt.serviceId,
                                                                alt.image,
                                                                isCustomMeal,
                                                                customAltMealPrice,
                                                              );
                                                            const thumbUrl =
                                                              isCustomMeal
                                                                ? ""
                                                                : servObj.image ||
                                                                alt.image ||
                                                                "";

                                                            return (
                                                              <div
                                                                key={
                                                                  alt.id || aIdx
                                                                }
                                                                className={`rounded-xl border-2 transition-all p-3.5 flex flex-col justify-between gap-3 relative ${isJustAdded
                                                                  ? "tripops-card-flash-anim "
                                                                  : ""
                                                                  }${isCardSelected
                                                                    ? "border-[#075985] bg-sky-50/50 ring-2 ring-[#075985]/30 shadow-md"
                                                                    : isCustomMeal
                                                                      ? "border-2 border-sky-400 bg-gradient-to-br from-sky-50/70 via-white to-sky-50/30 hover:border-sky-500 shadow-sm ring-1 ring-sky-200"
                                                                      : "border-slate-200 bg-white hover:border-[#075985]/50 shadow-2xs"
                                                                  }`}
                                                              >
                                                                {/* Header thẻ */}
                                                                <div className="flex items-center justify-between gap-2">
                                                                  <div className="flex items-center gap-2">
                                                                    <input
                                                                      type="checkbox"
                                                                      checked={
                                                                        isCardSelected
                                                                      }
                                                                      disabled={
                                                                        isMealLocked
                                                                      }
                                                                      onChange={() => {
                                                                        setSelectedMealKeys(
                                                                          (
                                                                            prev,
                                                                          ) => {
                                                                            const cur =
                                                                              prev[
                                                                              mealKey
                                                                              ] ||
                                                                              [];
                                                                            return {
                                                                              ...prev,
                                                                              [mealKey]:
                                                                                isCardSelected
                                                                                  ? cur.filter(
                                                                                    (
                                                                                      k,
                                                                                    ) =>
                                                                                      k !==
                                                                                      alt.id,
                                                                                  )
                                                                                  : [
                                                                                    ...cur,
                                                                                    alt.id,
                                                                                  ],
                                                                            };
                                                                          },
                                                                        );
                                                                      }}
                                                                      className="w-4 h-4 rounded text-[#075985] border-gray-300 cursor-pointer"
                                                                    />
                                                                    <span
                                                                      className={`text-[10px] font-bold px-2 py-0.5 rounded-full border flex items-center gap-1 shadow-2xs ${isCustomMeal
                                                                        ? "bg-sky-100 text-sky-900 border-sky-300"
                                                                        : "bg-slate-100 text-slate-700 border-slate-300"
                                                                        }`}
                                                                    >
                                                                      Lựa
                                                                      chọn đổi
                                                                      món
                                                                      (Option{" "}
                                                                      {aIdx + 2}
                                                                      )
                                                                    </span>
                                                                  </div>
                                                                  {!isMealLocked && (
                                                                    <button
                                                                      type="button"
                                                                      onClick={() =>
                                                                        handleSetDefaultMeal(
                                                                          dIdx,
                                                                          mIdx,
                                                                          aIdx,
                                                                        )
                                                                      }
                                                                      className="text-[10px] font-bold text-[#075985] hover:text-[#0C4A6E] bg-white hover:bg-[#F0F9FF] border border-[#075985]/40 px-2 py-0.5 rounded-full transition-colors flex items-center gap-1 shadow-2xs cursor-pointer"
                                                                      title="Đưa nhà hàng này lên làm Mặc định tiêu chuẩn"
                                                                    >
                                                                      <Star className="w-3 h-3 text-[#075985]" />
                                                                      Đặt làm
                                                                      mặc định
                                                                    </button>
                                                                  )}
                                                                </div>

                                                                {/* Body thẻ */}
                                                                <div className="flex gap-3">
                                                                  <div className="relative w-24 h-24 rounded-lg overflow-hidden flex-shrink-0 bg-gray-100 border border-gray-200">
                                                                    {isCustomMeal ||
                                                                      !thumbUrl ? (
                                                                      <div className="w-full h-full bg-gradient-to-br from-sky-100 via-sky-50 to-sky-200/80 flex flex-col items-center justify-center p-1.5 text-center select-none">
                                                                        <div className="w-9 h-9 rounded-xl bg-white/90 border border-sky-200/80 shadow-2xs flex items-center justify-center text-sky-700 mb-1">
                                                                          <Utensils className="w-5 h-5" />
                                                                        </div>
                                                                        <span className="text-[9px] font-bold text-sky-800 leading-none tracking-tight">
                                                                          {supplierTag(alt)}
                                                                        </span>
                                                                      </div>
                                                                    ) : (
                                                                      <img
                                                                        src={
                                                                          thumbUrl
                                                                        }
                                                                        alt={
                                                                          alt.restaurantName
                                                                        }
                                                                        className="w-full h-full object-cover"
                                                                      />
                                                                    )}
                                                                  </div>
                                                                  <div className="flex-1 min-w-0">
                                                                    <span
                                                                      className={`inline-block text-[10px] font-bold px-1.5 py-0.5 rounded mb-1 truncate max-w-full ${isCustomMeal
                                                                        ? "text-sky-700 bg-sky-100"
                                                                        : "text-[#075985] bg-[#F0F9FF]"
                                                                        }`}
                                                                    >
                                                                      {isCustomMeal
                                                                        ? supplierLabel(alt)
                                                                        : alt.providerName ||
                                                                        servObj.providerName ||
                                                                        "Tổ hợp Dịch vụ Du lịch Đối tác"}
                                                                    </span>
                                                                    <h5
                                                                      className="font-bold text-gray-900 text-xs sm:text-sm line-clamp-1 leading-tight"
                                                                      title={
                                                                        alt.restaurantName
                                                                      }
                                                                    >
                                                                      {
                                                                        alt.restaurantName
                                                                      }
                                                                    </h5>
                                                                    <p className="text-xs font-bold text-[#075985] mt-1">
                                                                      {supplierKind(alt) === "ai" && !(customAltMealPrice || meal.pricePerPerson) ? "Chưa có giá, cần nhập" : formatVND(
                                                                        getMealRefPricePerPerson(
                                                                          servObj,
                                                                          customAltMealPrice ||
                                                                          meal.pricePerPerson,
                                                                        ),
                                                                      )}
                                                                      <span className="text-[10px] font-normal text-gray-400">
                                                                        {" "}
                                                                        (giá
                                                                        tham
                                                                        khảo /
                                                                        người)
                                                                      </span>
                                                                    </p>
                                                                    {/* Ô nhập giá chênh lệch */}
                                                                    <div className="mt-2 pt-2 border-t border-dashed border-gray-200">
                                                                      <div className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
                                                                        <span className="text-[11px] font-semibold text-gray-700 flex-shrink-0">
                                                                          Chênh
                                                                          lệch:
                                                                        </span>
                                                                        <VietnameseMoneyInput
                                                                          signed
                                                                          value={String(
                                                                            alt.priceDifference ??
                                                                            0,
                                                                          )}
                                                                          disabled={
                                                                            isMealLocked
                                                                          }
                                                                          onValueChange={(
                                                                            raw,
                                                                          ) => {
                                                                            const val =
                                                                              parseInt(
                                                                                raw,
                                                                                10,
                                                                              ) ||
                                                                              0;
                                                                            updateAlternativeMeal(
                                                                              dIdx,
                                                                              mIdx,
                                                                              alt.id,
                                                                              {
                                                                                priceDifference:
                                                                                  val,
                                                                              },
                                                                            );
                                                                          }}
                                                                          className="w-24 h-6 px-1.5 text-xs font-bold text-gray-900 border border-gray-300 rounded bg-white focus:outline-none focus:ring-1 focus:ring-[#075985] flex-shrink-0 tabular-nums"
                                                                          placeholder="0"
                                                                        />
                                                                        <span className="text-[10px] text-gray-500 flex-shrink-0">
                                                                          đ/người
                                                                        </span>
                                                                        <span
                                                                          className={`text-[10px] font-bold px-1.5 py-0.5 rounded flex-shrink-0 ${(alt.priceDifference ||
                                                                            0) >
                                                                            0
                                                                            ? "text-slate-700 bg-slate-100 border border-slate-300"
                                                                            : (alt.priceDifference ||
                                                                              0) <
                                                                              0
                                                                              ? "text-emerald-800 bg-emerald-100 border border-emerald-300"
                                                                              : "text-gray-600 bg-gray-100"
                                                                            }`}
                                                                        >
                                                                          {(alt.priceDifference ||
                                                                            0) >
                                                                            0
                                                                            ? `Phụ thu +${formatVND(alt.priceDifference)}/người`
                                                                            : (alt.priceDifference ||
                                                                              0) <
                                                                              0
                                                                              ? `Giảm ${formatVND(alt.priceDifference)}/người`
                                                                              : "0đ chênh lệch"}
                                                                        </span>
                                                                      </div>
                                                                    </div>
                                                                  </div>
                                                                </div>

                                                                {/* Footer thẻ */}
                                                                <div className="flex items-center gap-2 pt-2 border-t border-gray-100">
                                                                  <button
                                                                    type="button"
                                                                    onClick={() =>
                                                                      setViewingServiceModal(
                                                                        servObj,
                                                                      )
                                                                    }
                                                                    className="flex-1 py-1.5 px-2.5 rounded-lg border border-gray-200 hover:border-sky-300 bg-white hover:bg-sky-50 text-[11px] font-semibold text-gray-700 flex items-center justify-center gap-1.5 transition-colors shadow-2xs cursor-pointer"
                                                                  >
                                                                    <FileText className="w-3.5 h-3.5 text-[#075985]" />
                                                                    Xem bài viết
                                                                    &amp; Bản đồ
                                                                  </button>
                                                                  {!isMealLocked && (
                                                                    <button
                                                                      type="button"
                                                                      onClick={() =>
                                                                        handleRemoveSingleMealCard(
                                                                          dIdx,
                                                                          mIdx,
                                                                          alt.id,
                                                                        )
                                                                      }
                                                                      className="py-1.5 px-2.5 rounded-lg border border-rose-200 hover:border-rose-300 bg-rose-50 hover:bg-rose-100 text-[11px] font-semibold text-rose-700 flex items-center justify-center gap-1 transition-colors cursor-pointer"
                                                                      title="Xóa nhà hàng này khỏi bữa ăn"
                                                                    >
                                                                      <Trash2 className="w-3.5 h-3.5" />
                                                                      Xóa
                                                                    </button>
                                                                  )}
                                                                </div>
                                                              </div>
                                                            );
                                                          },
                                                        )}
                                                      </div>
                                                    )}
                                                  </div>
                                                );
                                              })()}


                                            </div>
                                          )}
                                        </div>
                                      </div>
                                    );
                                  }
                                });
                              })()}
                            </div>
                          </div>
                        </div>
                      </div>
                    </div>
                  );
                })}

                {/* Button to add a new day at bottom of Section 3 */}
                <button
                  type="button"
                  onClick={addDay}
                  className="w-full py-3.5 border-2 border-dashed border-sky-300 rounded-2xl text-[#EA580C] bg-[#F0F9FF]/50 hover:bg-[#F97316]/15/70 font-semibold text-xs flex items-center justify-center gap-2 transition-all cursor-pointer shadow-2xs"
                >
                  <Plus className="w-4 h-4" />
                  Thêm ngày mới vào lịch trình tour (Ngày {itinerary.length + 1}
                  )
                </button>
              </div>
            </div>
          </div>
        )}

        {/* TAB 3: BẢNG GIÁ THEO ĐỘ TUỔI */}
        {activeTab === "pricing" && (
          <div className="space-y-6">
            {/* BẢNG GIÁ VÉ THEO PHÂN LOẠI ĐỘ TUỔI & MA TRẬN BÁO GIÁ LIÊN MINH (GỘP 1 BẢNG DUY NHẤT) */}
            {ownershipCollaboration ? (
              <DesignTourPricingTable rows={priceTable} onRowsChange={setPriceTable}
                company={company} agencies={coHostsList} agencyPricing={tour?.agencyPricing}
                isLead={isLeadCompany} onAdd={handleAddPriceRow} onRemove={handleRemovePriceRow} />
            ) : isCoHostedTour ? (
              <div className="bg-gradient-to-r from-purple-50 via-indigo-50/40 to-blue-50 border-2 border-[#F97316]/30 rounded-2xl p-5 space-y-4 shadow-sm">
                {/* Thanh Tiêu đề & Quyền hạn */}
                <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3 pb-3 border-b border-[#F97316]/30/80">
                  <div className="flex items-center gap-2.5">
                    <span className="w-9 h-9 rounded-2xl bg-[#F97316] text-white flex items-center justify-center font-bold text-sm shadow-xs flex-shrink-0">
                      <Handshake className="w-5 h-5" />
                    </span>
                    <div>
                      <h3 className="text-base font-extrabold text-purple-950 flex items-center gap-2">
                        Bảng Giá Vé Theo Độ Tuổi &amp; Ma Trận Báo Giá Liên Minh
                        ({coHostsList.length} Công Ty)
                      </h3>
                      <p className="text-xs text-purple-800/80 mt-0.5">
                        {isLeadCompany ? (
                          <span className="text-purple-900 font-medium">
                            👑 <strong>Bạn là Đơn vị chủ trì (Lead):</strong>{" "}
                            Bạn có toàn quyền thêm, sửa, xóa các khung phân loại
                            độ tuổi. Các công ty liên minh tự nhập báo giá chặng
                            của mình.
                          </span>
                        ) : (
                          <span className="text-indigo-900 font-medium">
                            {" "}
                            <strong>Bạn là Đối tác Liên minh (Partner):</strong>{" "}
                            Chỉ Đơn vị chủ trì (
                            {leadHost?.companyName || "Chủ trì"}) mới có quyền
                            thêm/xóa khung độ tuổi. Bạn chỉ được phép nhập báo
                            giá cho chặng của mình.
                          </span>
                        )}
                      </p>
                    </div>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    {/* Huy hiệu vai trò công ty hiện tại */}
                    <span className="text-xs font-bold text-purple-900 bg-white border border-purple-300 px-3 py-1 rounded-full flex items-center gap-1.5 shadow-2xs">
                      <Building2 className="w-3.5 h-3.5 text-[#F97316]" />
                      Đang thao tác: <strong>{company.name}</strong> (
                      {isLeadCompany ? "Đơn vị Chủ trì" : "Đối tác Liên minh"})
                    </span>

                    {/* Các nút bấm chỉ Đơn vị chủ trì mới có quyền thực hiện */}
                    {isLeadCompany ? (
                      <>
                        <Button
                          type="button"
                          variant="outline"
                          size="sm"
                          onClick={handleResetDefaultPriceRows}
                          className="text-xs h-8 px-2.5 text-[#EA580C] border-purple-300 hover:bg-[#F97316]/15/70 font-semibold shadow-2xs"
                          title="Khôi phục lại 3 khung giá mặc định (Người lớn, Trẻ em, Em bé)"
                        >
                          <RefreshCw className="w-3.5 h-3.5 mr-1 text-[#F97316]" />
                          Mẫu chuẩn 3 nhóm
                        </Button>

                        <Button
                          type="button"
                          size="sm"
                          onClick={handleAddPriceRow}
                          className="text-xs h-8 px-3 bg-purple-700 hover:bg-purple-800 text-white font-bold gap-1 shadow-2xs cursor-pointer"
                          title="Thêm một khung giá vé mới vào bảng"
                        >
                          <Plus className="w-3.5 h-3.5" />+ Thêm khung giá vé
                        </Button>
                      </>
                    ) : (
                      <span className="text-[11px] font-semibold text-gray-600 bg-gray-100 border border-[#CBD5E1] px-3 py-1 rounded-full flex items-center gap-1.5">
                        <Lock className="w-3 h-3 text-gray-500" />
                        Khung độ tuổi do Đơn vị chủ trì thiết lập (Chỉ xem)
                      </span>
                    )}
                  </div>
                </div>

                {/* BẢNG MA TRẬN DUY NHẤT KẾT HỢP PHÂN LOẠI ĐỘ TUỔI VÀ BÁO GIÁ CÁC CÔNG TY */}
                <div className="bg-white border-2 border-purple-300 rounded-2xl p-4 space-y-3 shadow-xs overflow-hidden">
                  <div className="overflow-x-auto rounded-2xl border border-[#CBD5E1] shadow-2xs">
                    <table className="w-full text-xs text-left">
                      <thead>
                        <tr className="bg-gray-100 text-gray-700 text-[11px] uppercase">
                          <th className="p-3 font-bold border-b border-[#CBD5E1] min-w-[210px]">
                            <div>Phân loại khách &amp; Độ tuổi áp dụng</div>
                            <span className="text-[10px] text-gray-500 font-normal lowercase">
                              {isLeadCompany
                                ? "(Chủ trì có quyền thêm/sửa/xóa)"
                                : "(Do chủ trì ban hành)"}
                            </span>
                          </th>

                          {coHostsList.map((ch, idx) => {
                            const isMe = ch.companyId === company.id;
                            return (
                              <th
                                key={ch.id || idx}
                                className={`p-3 font-bold border-b border-[#CBD5E1] min-w-[220px] transition-colors ${isMe
                                  ? "bg-[#F97316]/15/90 text-purple-950 border-x-2 border-t-2 border-purple-400 shadow-xs"
                                  : "bg-gray-100 text-gray-700"
                                  }`}
                              >
                                <div className="flex items-center justify-between gap-1 mb-1">
                                  <span
                                    className={`text-[10px] font-extrabold uppercase px-2 py-0.5 rounded ${isMe
                                      ? "bg-[#F97316] text-white shadow-2xs"
                                      : "bg-gray-200 text-gray-600 border border-gray-300 flex items-center gap-1"
                                      }`}
                                  >
                                    {isMe ? (
                                      "✏️ Chặng của bạn (Được sửa)"
                                    ) : (
                                      <>
                                        <Lock className="w-2.5 h-2.5" /> Đối tác
                                        (Chỉ xem)
                                      </>
                                    )}
                                  </span>
                                  <div className="flex items-center gap-1">
                                    {!isMe && isLeadCompany && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          ch.id &&
                                          handleRemovePartnerCoHost(ch.id)
                                        }
                                        className="p-1 text-gray-400 hover:text-red-600 rounded transition-colors"
                                        title="Xóa đối tác này khỏi liên minh"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                </div>
                                <div
                                  className={`font-bold text-xs truncate ${isMe ? "text-purple-950 font-extrabold" : "text-gray-900"}`}
                                >
                                  {ch.companyName} {isMe ? "(Bạn)" : ""}
                                </div>
                                <div
                                  className={`text-[10px] font-normal truncate mt-0.5 ${isMe ? "text-purple-800 font-medium" : "text-gray-500"}`}
                                >
                                  {ch.assignedSegments || `Chặng ${idx + 1}`}
                                </div>
                              </th>
                            );
                          })}

                          <th className="p-3 font-extrabold text-right border-b border-[#CBD5E1] bg-emerald-50 text-emerald-900 min-w-[180px]">
                            <div>ĐƠN GIÁ BÁN TRỌN GÓI</div>
                            <span className="text-[10px] text-emerald-700 font-medium lowercase">
                              (Tự động cộng dồn)
                            </span>
                          </th>
                        </tr>
                      </thead>

                      <tbody className="divide-y divide-gray-100 bg-white">
                        {priceTable.map((row, idx) => {
                          const isChildRow =
                            row.ageGroup === "child_2_11" ||
                            row.ageGroupLabel.toLowerCase().includes("trẻ em");
                          const totalRowPrice = getTotalQuoteForRow(row);

                          return (
                            <tr
                              key={row.ageGroup || idx}
                              className="hover:bg-[#F0F9FF]/20 transition-colors"
                            >
                              {/* Cột 1: Tên phân loại & Độ tuổi - CHỈ ĐƠN VỊ CHỦ TRÌ MỚI CÓ THỂ SỬA HOẶC XÓA */}
                              <td className="p-3 align-top bg-[#F0F9FF]/40">
                                {isLeadCompany ? (
                                  <div className="flex items-start gap-1.5">
                                    <div className="space-y-1 flex-1">
                                      <Input
                                        value={row.ageGroupLabel}
                                        onChange={(e) => {
                                          const updated = [...priceTable];
                                          updated[idx].ageGroupLabel =
                                            e.target.value;
                                          setPriceTable(updated);
                                        }}
                                        placeholder="Tên nhóm (VD: Người lớn, Trẻ em...)"
                                        className="text-xs h-7.5 font-bold text-gray-900 bg-white border-gray-300"
                                      />
                                      <Input
                                        value={row.ageRange ?? ""}
                                        onChange={(e) => {
                                          const updated = [...priceTable];
                                          updated[idx].ageRange =
                                            e.target.value;
                                          setPriceTable(updated);
                                        }}
                                        placeholder="Độ tuổi áp dụng..."
                                        className="text-[11px] h-6.5 text-gray-600 bg-[#F0F9FF]/80"
                                      />
                                    </div>
                                    {priceTable.length > 1 && (
                                      <button
                                        type="button"
                                        onClick={() =>
                                          handleRemovePriceRow(idx)
                                        }
                                        className="p-1.5 text-gray-400 hover:text-red-600 hover:bg-red-50 rounded transition-colors mt-0.5"
                                        title="Xóa khung giá này (Chỉ Đơn vị chủ trì có quyền)"
                                      >
                                        <Trash2 className="w-3.5 h-3.5" />
                                      </button>
                                    )}
                                  </div>
                                ) : (
                                  <div className="py-1">
                                    <div className="font-bold text-gray-900 text-xs flex items-center gap-1.5">
                                      <span>{row.ageGroupLabel}</span>
                                    </div>
                                    <div className="text-[11px] text-gray-500 font-medium mt-0.5">
                                      {row.ageRange || "Theo quy định"}
                                    </div>
                                  </div>
                                )}
                              </td>

                              {/* Các Cột Báo Giá Của Từng Công Ty */}
                              {coHostsList.map((ch, cIdx) => {
                                const isMe = ch.companyId === company.id;
                                const quoteVal = getPartnerQuoteForRow(ch, row);

                                return (
                                  <td
                                    key={ch.id || cIdx}
                                    className={`p-3 align-top ${isMe
                                      ? "bg-[#F0F9FF]/50 border-x-2 border-purple-300"
                                      : "bg-[#F0F9FF]/30 text-gray-700 cursor-not-allowed select-none"
                                      }`}
                                  >
                                    {isMe ? (
                                      <div className="space-y-1">
                                        <div className="relative">
                                          <VietnameseMoneyInput
                                            value={String(getMyQuoteForRow(row) || 0)}
                                            onValueChange={(raw) =>
                                              setMyQuoteForRow(
                                                row,
                                                parseInt(raw, 10) || 0,
                                              )
                                            }
                                            className="w-full rounded-md px-3 text-xs font-bold text-purple-950 bg-white border-2 border-purple-400 focus:outline-none focus:border-purple-600 focus:ring-1 focus:ring-purple-400 pr-10 h-8.5 shadow-2xs tabular-nums"
                                            placeholder="Nhập giá..."
                                          />
                                          <span className="absolute right-2.5 top-1/2 -translate-y-1/2 text-[10px] text-[#EA580C] font-extrabold">
                                            VNĐ
                                          </span>
                                        </div>
                                        <div className="flex items-center justify-between text-[10px]">
                                          {isChildRow ? (
                                            <button
                                              type="button"
                                              onClick={() =>
                                                setMyQuoteForRow(
                                                  row,
                                                  Math.round(
                                                    myQuoteAdult * 0.7,
                                                  ),
                                                )
                                              }
                                              className="text-[#EA580C] hover:text-purple-900 underline font-medium cursor-pointer"
                                              title="Tính nhanh 70% giá người lớn"
                                            >
                                              Gợi ý 70% (
                                              {formatVND(
                                                Math.round(myQuoteAdult * 0.7),
                                              )}
                                              )
                                            </button>
                                          ) : (
                                            <span className="text-gray-400 text-[10px]">
                                              Quy đổi:
                                            </span>
                                          )}
                                          <span className="font-bold text-purple-800">
                                            ={" "}
                                            {getMyQuoteForRow(row) === 0
                                              ? "0đ (Miễn phí)"
                                              : formatVND(
                                                getMyQuoteForRow(row),
                                              )}
                                          </span>
                                        </div>
                                      </div>
                                    ) : (
                                      <div className="flex items-center justify-between text-xs py-1.5 px-2.5 bg-gray-100/70 rounded border border-[#CBD5E1] mt-1">
                                        <span className="font-semibold text-gray-800">
                                          {quoteVal === 0
                                            ? "0đ (Miễn phí)"
                                            : formatVND(quoteVal)}
                                        </span>
                                        <span
                                          className="text-gray-400 flex items-center gap-1 text-[10px]"
                                          title={`Chỉ ${ch.companyName} được sửa cột này`}
                                        >
                                          <Lock className="w-3 h-3 text-gray-400" />
                                        </span>
                                      </div>
                                    )}
                                  </td>
                                );
                              })}

                              {/* Cột Cuối: ĐƠN GIÁ BÁN TRỌN GÓI */}
                              <td className="p-3 text-right bg-emerald-50/70 font-black text-emerald-800 text-sm align-middle">
                                {totalRowPrice === 0
                                  ? "0đ (Miễn phí)"
                                  : formatVND(totalRowPrice)}
                              </td>
                            </tr>
                          );
                        })}

                        {/* Hàng Dịch vụ chặng bao gồm */}
                        <tr className="hover:bg-[#F0F9FF]/20 transition-colors">
                          <td className="p-3 font-bold text-gray-900 align-top bg-[#F0F9FF]/40">
                            <div className="text-xs">Dịch vụ chặng bao gồm</div>
                            <span className="text-[10px] text-gray-500 font-normal">
                              KS, ăn uống, vé, xe...
                            </span>
                          </td>
                          {coHostsList.map((ch, idx) => {
                            const isMe = ch.companyId === company.id;

                            return (
                              <td
                                key={ch.id || idx}
                                className={`p-3 align-top ${isMe
                                  ? "bg-[#F0F9FF]/50 border-x-2 border-purple-300"
                                  : "bg-[#F0F9FF]/30 text-gray-700"
                                  }`}
                              >
                                {isMe ? (
                                  <Textarea
                                    value={myQuoteNote}
                                    onChange={(e) =>
                                      setMyQuoteNote(e.target.value)
                                    }
                                    rows={2}
                                    placeholder="Diễn giải dịch vụ bao gồm chặng của công ty bạn..."
                                    className="text-[11px] bg-white border border-purple-300 rounded-lg p-2 focus:ring-1 focus:ring-purple-400 resize-none leading-relaxed"
                                  />
                                ) : (
                                  <div className="p-2 rounded bg-gray-100/60 border border-[#CBD5E1] text-[11px] text-gray-600 italic line-clamp-3">
                                    "
                                    {ch.quoteNote ||
                                      ch.notes ||
                                      "Đối tác đang chuẩn bị chi tiết dịch vụ chặng..."}
                                    "
                                  </div>
                                )}
                              </td>
                            );
                          })}
                          <td className="p-3 text-center bg-emerald-50/70 text-emerald-900 text-[11px] font-medium align-middle">
                            Cộng gộp toàn bộ dịch vụ các chặng thành tour hoàn
                            chỉnh
                          </td>
                        </tr>

                        {/* Hàng Trạng thái & Thao tác chốt giá */}
                        <tr className="bg-[#F0F9FF]/50">
                          <td className="p-3 font-bold text-gray-900 align-middle bg-[#F0F9FF]/60">
                            <div className="text-xs">Trạng thái chốt giá</div>
                          </td>
                          {coHostsList.map((ch, idx) => {
                            const isMe = ch.companyId === company.id;

                            return (
                              <td
                                key={ch.id || idx}
                                className={`p-3 align-middle ${isMe
                                  ? "bg-[#F0F9FF]/50 border-x-2 border-b-2 border-purple-400"
                                  : "bg-[#F0F9FF]/30 text-center"
                                  }`}
                              >
                                {isMe ? (
                                  <Button
                                    type="button"
                                    size="sm"
                                    onClick={() => {
                                      const newStatus =
                                        myQuoteStatus === "submitted"
                                          ? "draft"
                                          : "submitted";
                                      setMyQuoteStatus(newStatus);
                                    }}
                                    className={`w-full text-xs font-bold py-1.5 h-8 shadow-xs cursor-pointer ${myQuoteStatus === "submitted"
                                      ? "bg-emerald-600 hover:bg-emerald-700 text-white"
                                      : "bg-[#F97316] hover:bg-[#EA580C] text-white"
                                      }`}
                                  >
                                    {myQuoteStatus === "submitted"
                                      ? "✓ Đã chốt báo giá"
                                      : "Xác nhận chốt giá"}
                                  </Button>
                                ) : (
                                  <span
                                    className={`inline-flex items-center gap-1 text-[11px] font-bold px-2.5 py-1 rounded-full ${ch.quoteStatus === "submitted"
                                      ? "bg-emerald-100 text-emerald-700 border border-emerald-200"
                                      : "bg-amber-50 text-amber-700 border border-amber-200"
                                      }`}
                                  >
                                    {ch.quoteStatus === "submitted"
                                      ? "🟢 Đã chốt báo giá"
                                      : "⏳ Đang soạn thảo"}
                                  </span>
                                )}
                              </td>
                            );
                          })}
                          <td className="p-3 text-center bg-emerald-50/70 align-middle">
                            {(() => {
                              const allSubmitted =
                                coHostsList.length > 0 &&
                                coHostsList.every((ch) =>
                                  ch.companyId === company.id
                                    ? myQuoteStatus === "submitted"
                                    : ch.quoteStatus === "submitted",
                                );
                              return (
                                <span
                                  className={`inline-block text-[11px] font-bold px-2.5 py-1 rounded-full ${allSubmitted
                                    ? "bg-emerald-200 text-emerald-900 border border-emerald-300"
                                    : "bg-amber-100 text-amber-800 border border-amber-300"
                                    }`}
                                >
                                  {allSubmitted
                                    ? "✓ Đủ báo giá toàn đoàn"
                                    : "Chờ đối tác chốt"}
                                </span>
                              );
                            })()}
                          </td>
                        </tr>
                      </tbody>
                    </table>
                  </div>

                  {/* Hộp giải thích nghiệp vụ */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 pt-1">
                    <div className="bg-emerald-50/80 p-3 rounded-lg border border-emerald-200 text-xs text-emerald-950 flex items-start gap-2">
                      <span className="text-sm"></span>
                      <p className="leading-relaxed text-[11px]">
                        <strong>
                          Cơ chế tính giá &amp; Đón/trả khách linh hoạt theo
                          chặng:
                        </strong>{" "}
                        Khi hành khách đặt booking và chỉ chọn tham gia một số
                        chặng (ví dụ: rời đoàn sau Chặng 1 hoặc nhập đoàn tại
                        Chặng 3), hệ thống điều hành booking sẽ tự động tính giá
                        vé từng người bằng tổng đơn giá của các chặng mà khách
                        thực tế tham gia.
                      </p>
                    </div>

                    <div className="bg-[#F0F9FF]/80 p-3 rounded-lg border border-[#CBD5E1] text-xs text-blue-950 flex items-start gap-2">
                      <span className="text-sm">ℹ️</span>
                      <p className="leading-relaxed text-[11px]">
                        <strong>Tự động nhận diện độ tuổi:</strong> Khi khách
                        hàng nhập ngày sinh hoặc tải danh sách bằng Excel, hệ
                        thống sẽ tự tính số tuổi đến ngày khởi hành để áp dụng
                        chính xác mức giá từ bảng phân loại trên.
                      </p>
                    </div>
                  </div>
                </div>
              </div>
            ) : (
              /* TOUR ĐƠN LẺ KHÔNG LIÊN MINH (1 CÔNG TY) */
              <div className="space-y-3">
                <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-gray-100 pb-2">
                  <div>
                    <h3 className="text-sm font-bold text-gray-900 flex items-center gap-1.5">
                      <Banknote className="w-4 h-4 text-emerald-600" />
                      {ownershipCollaboration ? "Bảng giá riêng của Agency theo độ tuổi" : "Bảng giá vé theo phân loại độ tuổi"}
                    </h3>
                    <p className="text-xs text-gray-500 mt-0.5">
                      {ownershipCollaboration ? "Chỉ cập nhật phần giá của công ty bạn. Hệ thống cộng giá các Agency để hiển thị cho Customer. " : "Quy định đơn giá áp dụng cho từng đối tượng hành khách. "}
                      Bạn có thể thêm, chỉnh sửa hoặc xóa các khung giá vé tùy
                      theo chính sách của tour.
                    </p>
                  </div>

                  <div className="flex items-center gap-2 flex-wrap">
                    <Button
                      type="button"
                      size="sm"
                      onClick={handleAddPriceRow}
                      className="text-xs h-8 px-3 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold gap-1 shadow-2xs"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      Thêm khung giá vé
                    </Button>
                  </div>
                </div>

                <div className="overflow-x-auto border border-[#CBD5E1] rounded-2xl shadow-2xs">
                  <table className="w-full text-xs">
                    <thead>
                      <tr className="bg-gray-100 text-gray-700">
                        <th className="p-3 text-left w-[42%] font-semibold">
                          Tên phân loại khách
                        </th>
                        <th className="p-3 text-center w-[26%] font-semibold">
                          Khoảng tuổi áp dụng
                        </th>
                        <th className="p-3 text-right w-[24%] font-semibold">
                          Đơn giá vé (VNĐ)
                        </th>
                        <th className="p-3 text-center w-[8%] font-semibold">
                          Thao tác
                        </th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {priceTable.map((row, idx) => (
                        <tr
                          key={idx}
                          className="hover:bg-[#F0F9FF]/70 transition-colors"
                        >
                          <td className="p-3">
                            <Input
                              value={row.ageGroupLabel}
                              onChange={(e) => {
                                const updated = [...priceTable];
                                updated[idx].ageGroupLabel = e.target.value;
                                setPriceTable(updated);
                              }}
                              placeholder="Tên nhóm (VD: Người lớn, Trẻ em...)"
                              className="text-xs h-8 font-semibold text-gray-900"
                            />
                          </td>

                          <td className="p-3 text-center">
                            <div className="inline-flex items-center justify-center gap-2 bg-[#F0F9FF] px-3 py-1 rounded-xl border border-[#CBD5E1] shadow-2xs">
                              <span className="text-[11px] text-gray-500 font-medium">
                                Từ
                              </span>
                              <Input
                                type="number"
                                min={0}
                                max={120}
                                value={row.minAge ?? ""}
                                onChange={(e) => {
                                  const updated = [...priceTable];
                                  const val =
                                    e.target.value === ""
                                      ? undefined
                                      : parseInt(e.target.value);
                                  updated[idx].minAge =
                                    val !== undefined && !isNaN(val)
                                      ? Math.max(0, val)
                                      : undefined;
                                  setPriceTable(updated);
                                }}
                                placeholder="0"
                                className="text-xs h-8 w-14 text-center font-bold text-[#075985] bg-white border-gray-300 focus:border-[#075985] px-1 shadow-2xs"
                              />
                              <span className="text-gray-400 font-semibold">
                                -
                              </span>
                              <span className="text-[11px] text-gray-500 font-medium">
                                Đến
                              </span>
                              <Input
                                type="number"
                                min={0}
                                max={120}
                                value={row.maxAge ?? ""}
                                onChange={(e) => {
                                  const updated = [...priceTable];
                                  const val =
                                    e.target.value === ""
                                      ? undefined
                                      : parseInt(e.target.value);
                                  updated[idx].maxAge =
                                    val !== undefined && !isNaN(val)
                                      ? Math.max(0, val)
                                      : undefined;
                                  setPriceTable(updated);
                                }}
                                placeholder="120"
                                className="text-xs h-8 w-14 text-center font-bold text-[#075985] bg-white border-gray-300 focus:border-[#075985] px-1 shadow-2xs"
                              />
                              <span className="text-[11px] text-gray-600 font-medium">
                                tuổi
                              </span>
                            </div>
                          </td>
                          <td className="p-3 text-right">
                            <div className="flex items-center justify-end gap-1.5">
                              <VietnameseMoneyInput
                                value={String(row.price ?? 0)}
                                onValueChange={(raw) => {
                                  const updated = [...priceTable];
                                  updated[idx].price = Math.max(
                                    0,
                                    parseInt(raw, 10) || 0,
                                  );
                                  setPriceTable(updated);
                                }}
                                className="w-full rounded-md border border-input bg-white px-3 text-xs h-8 text-right font-bold text-[#075985] max-w-[160px] focus:outline-none focus:ring-2 focus:ring-[#075985]/30 tabular-nums"
                              />
                              <span className="text-[11px] text-gray-500 font-medium">
                                đ
                              </span>
                            </div>
                          </td>
                          <td className="p-3 text-center">
                            <button
                              type="button"
                              onClick={() => handleRemovePriceRow(idx)}
                              disabled={priceTable.length <= 1}
                              className="p-1.5 text-gray-400 hover:text-rose-600 hover:bg-rose-50 rounded-lg transition-colors disabled:opacity-30 disabled:cursor-not-allowed"
                              title={
                                priceTable.length <= 1
                                  ? "Cần giữ tối thiểu 1 khung giá"
                                  : "Xóa khung giá này"
                              }
                            >
                              <Trash2 className="w-4 h-4" />
                            </button>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>

                <div className="p-2.5 bg-[#F0F9FF]/70 border border-[#CBD5E1] rounded-2xl flex items-center justify-between text-xs text-blue-900">
                  <div className="flex items-center gap-2">
                    <Info className="w-4 h-4 text-[#075985] flex-shrink-0" />
                    <span>
                      Khi khách hàng nhập ngày sinh hoặc tải danh sách bằng
                      Excel, hệ thống sẽ tự tính số tuổi đến ngày khởi hành để
                      áp dụng chính xác mức giá từ bảng trên.
                    </span>
                  </div>
                </div>
              </div>
            )}
          </div>
        )}

        {/* TAB 4: QUY ĐỊNH & CHÍNH SÁCH */}
        {activeTab === "regulations" && (
          <div className="space-y-6">
            {isGeneralLocked && (
              <div className="bg-slate-50 border border-slate-200 rounded-xl p-3 flex items-center gap-2.5 text-xs text-slate-700">
                <Info className="w-4 h-4 text-slate-500 flex-shrink-0" />
                <span>
                  Bạn có thể thêm và chỉnh sửa các mục do công ty bạn tạo; các mục của đơn vị khác chỉ xem. Lời nhắn kết thúc tour do Đơn vị chủ trì (<strong>{leadHost?.companyName || "Đơn vị chủ trì"}</strong>) quản lý.
                </span>
              </div>
            )}
            {!props.customerMode && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-slate-200 bg-slate-50/60 p-3">
                <p className="text-xs text-slate-600">Nhập nhanh cả 3 mục từ một file Excel (3 sheet: Bao gồm, Không bao gồm, Lưu ý). Mục đã có sẽ được bỏ qua.</p>
                <div className="flex items-center gap-2">
                  <button type="button" onClick={downloadPolicyTemplate}
                    className="px-3 py-1.5 text-xs rounded-lg border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 font-medium flex items-center gap-1.5 shadow-2xs cursor-pointer">
                    <Download className="w-3.5 h-3.5" /> File mẫu Excel
                  </button>
                  <button type="button" onClick={() => policyFileRef.current?.click()}
                    className="px-3 py-1.5 text-xs rounded-lg border border-emerald-600/40 bg-emerald-50 text-emerald-800 hover:bg-emerald-100 font-medium flex items-center gap-1.5 shadow-2xs cursor-pointer">
                    <FileSpreadsheet className="w-3.5 h-3.5" /> Nhập từ Excel
                  </button>
                  <input ref={policyFileRef} type="file" accept=".xlsx,.xls" className="hidden"
                    onChange={(event) => { const file = event.target.files?.[0]; if (file) importPolicies(file); }} />
                </div>
              </div>
            )}
            {policyImportError && <NotificationMessage tone="error" message={policyImportError} />}
            {/* GIÁ BAO GỒM */}
            <div className="space-y-2">
              <Label className="text-xs font-bold text-emerald-800 flex items-center gap-1.5 uppercase">
                <CheckCircle className="w-4 h-4 text-emerald-600" />
                Giá tour bao gồm:
              </Label>
              <div className="space-y-1.5">
                {inclusionItems.map((item, idx) => {
                  const canEditItem = !isCoHostedTour || !item.agencyId || item.agencyId === company.id;
                  return (
                    <div key={item.id || idx} className="flex items-center gap-2">
                      {isCoHostedTour && renderOwnerLogo(item.agencyId || defaultTextOwnerId)}
                      <Input
                        value={item.text}
                        disabled={!canEditItem}
                        onChange={(e) => {
                          const updated = [...inclusionItems];
                          updated[idx] = { ...item, text: e.target.value };
                          setInclusionItems(updated);
                        }}
                        className="text-xs"
                      />
                      {canEditItem ? (
                        <button
                          type="button"
                          onClick={() =>
                            setInclusionItems(inclusionItems.filter((_, i) => i !== idx))
                          }
                          className="w-20 h-9 shrink-0 inline-flex items-center justify-center rounded-md text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors" title="Xóa mục"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ) : (
                        <span className="w-20 shrink-0" aria-hidden="true" />
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <Input
                  value={newInclusion}
                  onChange={(e) => setNewInclusion(e.target.value)}
                  placeholder="Thêm mục bao gồm..."
                  className="text-xs"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newInclusion.trim()) {
                        setInclusionItems([...inclusionItems, { id: `inc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: newInclusion.trim(), agencyId: company.id }]);
                        setNewInclusion("");
                      }
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-20 h-9 shrink-0"
                  onClick={() => {
                    if (newInclusion.trim()) {
                      setInclusionItems([...inclusionItems, { id: `inc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: newInclusion.trim(), agencyId: company.id }]);
                      setNewInclusion("");
                    }
                  }}
                >
                  Thêm
                </Button>
              </div>
            </div>

            {/* GIÁ KHÔNG BAO GỒM */}
            <div className="space-y-2 border-t border-gray-100 pt-4">
              <Label className="text-xs font-bold text-red-800 flex items-center gap-1.5 uppercase">
                <XCircle className="w-4 h-4 text-red-600" />
                Giá tour không bao gồm:
              </Label>
              <div className="space-y-1.5">
                {exclusionItems.map((item, idx) => {
                  const canEditItem = !isCoHostedTour || !item.agencyId || item.agencyId === company.id;
                  return (
                    <div key={item.id || idx} className="flex items-center gap-2">
                      {isCoHostedTour && renderOwnerLogo(item.agencyId || defaultTextOwnerId)}
                      <Input
                        value={item.text}
                        disabled={!canEditItem}
                        onChange={(e) => {
                          const updated = [...exclusionItems];
                          updated[idx] = { ...item, text: e.target.value };
                          setExclusionItems(updated);
                        }}
                        className="text-xs"
                      />
                      {canEditItem ? (
                        <button
                          type="button"
                          onClick={() =>
                            setExclusionItems(exclusionItems.filter((_, i) => i !== idx))
                          }
                          className="w-20 h-9 shrink-0 inline-flex items-center justify-center rounded-md text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors" title="Xóa mục"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ) : (
                        <span className="w-20 shrink-0" aria-hidden="true" />
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <Input
                  value={newExclusion}
                  onChange={(e) => setNewExclusion(e.target.value)}
                  placeholder="Thêm mục không bao gồm..."
                  className="text-xs"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newExclusion.trim()) {
                        setExclusionItems([...exclusionItems, { id: `exc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: newExclusion.trim(), agencyId: company.id }]);
                        setNewExclusion("");
                      }
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-20 h-9 shrink-0"
                  onClick={() => {
                    if (newExclusion.trim()) {
                      setExclusionItems([...exclusionItems, { id: `exc-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: newExclusion.trim(), agencyId: company.id }]);
                      setNewExclusion("");
                    }
                  }}
                >
                  Thêm
                </Button>
              </div>
            </div>

            {/* ĐIỀU KIỆN & LƯU Ý */}
            <div className="space-y-2 border-t border-gray-100 pt-4">
              <Label className="text-xs font-bold text-amber-900 flex items-center gap-1.5 uppercase">
                <Info className="w-4 h-4 text-amber-600" />
                Điều kiện &amp; Lưu ý khi đi tour:
              </Label>
              <div className="space-y-1.5">
                {regulationItems.map((item, idx) => {
                  const canEditItem = !isCoHostedTour || !item.agencyId || item.agencyId === company.id;
                  return (
                    <div key={item.id || idx} className="flex items-center gap-2">
                      {isCoHostedTour && renderOwnerLogo(item.agencyId || defaultTextOwnerId)}
                      <Input
                        value={item.text}
                        disabled={!canEditItem}
                        onChange={(e) => {
                          const updated = [...regulationItems];
                          updated[idx] = { ...item, text: e.target.value };
                          setRegulationItems(updated);
                        }}
                        className="text-xs"
                      />
                      {canEditItem ? (
                        <button
                          type="button"
                          onClick={() =>
                            setRegulationItems(regulationItems.filter((_, i) => i !== idx))
                          }
                          className="w-20 h-9 shrink-0 inline-flex items-center justify-center rounded-md text-gray-400 hover:text-red-600 hover:bg-red-50 transition-colors" title="Xóa mục"
                        >
                          <Trash2 className="w-4 h-4" />
                        </button>
                      ) : (
                        <span className="w-20 shrink-0" aria-hidden="true" />
                      )}
                    </div>
                  );
                })}
              </div>
              <div className="flex items-center gap-2">
                <Input
                  value={newRegulation}
                  onChange={(e) => setNewRegulation(e.target.value)}
                  placeholder="Thêm điều kiện / lưu ý mới..."
                  className="text-xs"
                  onKeyDown={(e) => {
                    if (e.key === "Enter") {
                      e.preventDefault();
                      if (newRegulation.trim()) {
                        setRegulationItems([...regulationItems, { id: `pol-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: newRegulation.trim(), agencyId: company.id }]);
                        setNewRegulation("");
                      }
                    }
                  }}
                />
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="w-20 h-9 shrink-0"
                  onClick={() => {
                    if (newRegulation.trim()) {
                      setRegulationItems([...regulationItems, { id: `pol-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`, text: newRegulation.trim(), agencyId: company.id }]);
                      setNewRegulation("");
                    }
                  }}
                >
                  Thêm
                </Button>
              </div>
            </div>

            {/* LỜI NHẮN TỪ CÔNG TY */}
            <div className="space-y-2 border-t border-gray-100 pt-4">
              <Label className="text-xs font-bold text-gray-900">
                Lời nhắn / Khẩu hiệu kết thúc tour từ Công ty du lịch
              </Label>
              <Input
                value={companyNote}
                disabled={isGeneralLocked}
                onChange={(e) => setCompanyNote(e.target.value)}
                placeholder="VD: VIETTRAVEL KÍNH CHÚC QUÝ KHÁCH MỘT CHUYẾN ĐI VUI VẺ!"
                className="text-sm font-semibold text-red-600"
              />
            </div>
          </div>
        )}

        {activeTab === "preview" && (
          <section className="space-y-4" aria-label="Mô phỏng tour dành cho khách hàng">
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-sky-200 bg-sky-50 px-4 py-3 text-sm text-sky-900">
              <p>Nội dung đang thiết kế · {isCustom ? `Phiên bản v${tour?.version || 1}` : "Tour đăng bán"}. Chưa lưu thay đổi.</p>
              <Button type="button" size="sm" variant="outline" onClick={() => setActiveTab("general")}>Quay lại thiết kế</Button>
            </div>
            <TourDetailPage tour={previewTour} services={mockServices} currentUser={company} previewOnly
              onBack={() => setActiveTab("general")} />
          </section>
        )}
      </div>

      {props.customerMode && <div className="space-y-4 border-t border-[#CBD5E1] bg-white p-5">
        {props.customerContent}
        <div className="flex gap-2"><Button type="button" variant="outline" disabled={saving} onClick={onBack}>Hủy</Button>
          <Button type="button" disabled={saving} onClick={() => void handleSubmit()} className="bg-[#075985] text-white">{saving ? "Đang gửi…" : props.customerSubmitLabel || "Gửi yêu cầu thay đổi cho Agency"}</Button>
        </div>
      </div>}
      {/* Modal Mời Đối Tác Liên Minh Đa Công Ty */}
      {showAddCoHostModal && (
        <div className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4">
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl space-y-4 border border-gray-100">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div className="flex items-center gap-2.5">
                <div className="w-9 h-9 rounded-2xl bg-[#F97316]/15 text-[#EA580C] flex items-center justify-center font-bold shadow-xs">
                  <UserPlus className="w-5 h-5" />
                </div>
                <div>
                  <h3 className="font-bold text-gray-900 text-base">
                    Mời Đối Tác Lữ Hành Liên Minh
                  </h3>
                  <p className="text-xs text-gray-500">
                    Mở rộng tour phối hợp cùng thực hiện dịch vụ (
                    {coHostsList.length} công ty hiện tại)
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setShowAddCoHostModal(false)}
                className="text-gray-400 hover:text-gray-600 p-1.5 rounded-lg hover:bg-gray-100"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="space-y-3.5 text-xs">
              <div>
                <Label className="text-xs font-semibold text-gray-700">
                  Chọn Công ty Du lịch đối tác{" "}
                  <span className="text-red-500">*</span>
                </Label>
                <select
                  value={newPartnerCompanyId}
                  onChange={(e) => setNewPartnerCompanyId(e.target.value)}
                  className="w-full mt-1 px-3 py-2 text-xs border border-gray-300 rounded-lg bg-white focus:outline-none focus:ring-2 focus:ring-[#F97316] font-medium"
                >
                  <option value="">-- Chọn công ty lữ hành đối tác --</option>
                  {mockTourCompanies
                    .filter(
                      (c) =>
                        c.id !== company.id &&
                        !coHostsList.some((ch) => ch.companyId === c.id),
                    )
                    .map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.address})
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <Label className="text-xs font-semibold text-gray-700">
                  Chặng / Dịch vụ phân công đảm nhiệm{" "}
                  <span className="text-red-500">*</span>
                </Label>
                <Input
                  value={newPartnerSegment}
                  onChange={(e) => setNewPartnerSegment(e.target.value)}
                  placeholder="VD: Phụ trách khách sạn & ẩm thực chặng 2 (Ngày 3–4 tại Đà Lạt/Hà Giang)"
                  className="mt-1 text-xs"
                />
              </div>

              <div>
                <Label className="text-xs font-semibold text-gray-700">
                  Dự trù kinh phí chặng của đối tác (VNĐ / khách)
                </Label>
                <div className="relative mt-1">
                  <Input
                    type="number"
                    step={50000}
                    value={newPartnerBudget}
                    onChange={(e) =>
                      setNewPartnerBudget(Number(e.target.value) || 0)
                    }
                    className="text-xs pr-12 font-bold"
                  />
                  <span className="absolute right-3 top-1/2 -translate-y-1/2 text-gray-400 font-bold text-xs">
                    VNĐ
                  </span>
                </div>
              </div>

              <div>
                <Label className="text-xs font-semibold text-gray-700">
                  Ghi chú phối hợp / Lời nhắn mời tham gia
                </Label>
                <Textarea
                  value={newPartnerNotes}
                  onChange={(e) => setNewPartnerNotes(e.target.value)}
                  rows={2}
                  placeholder="VD: Nhờ quý công ty chuẩn bị thực đơn đặc sản địa phương và phòng khách sạn tiêu chuẩn 4 sao..."
                  className="mt-1 text-xs"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-3 border-t border-gray-100">
              <Button
                type="button"
                variant="outline"
                onClick={() => setShowAddCoHostModal(false)}
                className="text-xs"
              >
                Hủy bỏ
              </Button>
              <Button
                type="button"
                disabled={!newPartnerCompanyId}
                onClick={() =>
                  handleAddPartnerCoHost(
                    newPartnerCompanyId,
                    newPartnerSegment,
                    newPartnerBudget,
                    newPartnerNotes,
                  )
                }
                className="bg-[#F97316] hover:bg-[#EA580C] text-white font-semibold text-xs shadow-xs"
              >
                <UserPlus className="w-3.5 h-3.5 mr-1" />
                Xác nhận mời vào liên minh
              </Button>
            </div>
          </div>
        </div>
      )}

      {/* Service Blog Detail Modal (Xem bài viết & Bản đồ) */}
      <ServiceBlogDetailModal
        service={viewingServiceModal}
        isOpen={Boolean(viewingServiceModal)}
        onClose={() => setViewingServiceModal(null)}
      />

      {/* Modal xem lại yêu cầu thiết kế của khách hàng */}
      <CustomRequestDetailModal
        isOpen={showCustomerRequestModal}
        onClose={() => setShowCustomerRequestModal(false)}
        request={customRequest ?? null}
        userRole="agency"
      />
    </div>
  );
}

function PartnerServiceSelect({
  services,
  initialDest,
  placeholder,
  selectClass,
  formatLabel,
  onSelect,
}: {
  services: Service[];
  initialDest: string;
  placeholder: string;
  selectClass: string;
  formatLabel: (s: Service) => string;
  onSelect: (s: Service) => void;
}) {
  const provinceOf = (s: Service) => (s.province || s.location || "").trim();
  const provinces = Array.from(
    new Set(services.map(provinceOf).filter(Boolean)),
  ).sort((a, b) => a.localeCompare(b, "vi"));

  const [selectedProvince, setSelectedProvince] = useState<string>(() => {
    const target = initialDest.trim().toLowerCase();
    if (!target) return "all";
    const match = provinces.find((p) => p.toLowerCase().includes(target) || target.includes(p.toLowerCase()));
    return match || "all";
  });

  const filtered =
    selectedProvince === "all"
      ? services
      : services.filter((s) => provinceOf(s) === selectedProvince);

  return (
    <div className="grid grid-cols-1 sm:grid-cols-[200px_1fr] gap-2">
      <select
        aria-label="Lọc dịch vụ theo tỉnh thành"
        value={selectedProvince}
        onChange={(e) => setSelectedProvince(e.target.value)}
        className={`h-9 px-2.5 rounded-lg border bg-white text-xs font-medium text-gray-700 focus:outline-none focus:ring-2 cursor-pointer shadow-2xs ${selectClass}`}
      >
        <option value="all">Tất cả tỉnh/thành ({services.length})</option>
        {provinces.map((prov) => {
          const count = services.filter((s) => provinceOf(s) === prov).length;
          return (
            <option key={prov} value={prov}>
              {prov} ({count})
            </option>
          );
        })}
      </select>
      <select
        onChange={(e) => {
          const selectedId = e.target.value;
          if (!selectedId) return;
          const foundServ = services.find((s) => s.id === selectedId);
          if (foundServ) onSelect(foundServ);
          e.target.value = "";
        }}
        className={`w-full h-9 px-3 rounded-lg border bg-white text-xs font-semibold text-gray-800 focus:outline-none focus:ring-2 cursor-pointer shadow-2xs ${selectClass}`}
        defaultValue=""
      >
        <option value="">{placeholder}</option>
        {filtered.map((serv) => (
          <option key={serv.id} value={serv.id}>
            {formatLabel(serv)}
          </option>
        ))}
      </select>
    </div>
  );
}

export const CompanyTourManagement = AgencyTourManagement;
