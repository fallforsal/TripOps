import { countPendingCoHostInvites } from "@/app/lib/designAlliance";
import { AgencyDesignWorkspace } from "./AgencyDesignWorkspace";
import { useOpenRequestBadge } from "./AgencyOpenRequests";
import { openInvitationToRequest, openPartnerInvitations, type OpenPartnerInvitation } from "@/app/services/openRequests";
import { useEffect, useState } from "react";
import {
  Tour,
  Booking,
  User,
  Service,
  TourCompany,
  CustomTourRequest,
  BookingAgencyShare,
  BookingAssignedGuide,
  BookingAttractionCheckin,
  BookingIncident,
  ProviderGroupReservationRequest,
} from "@/app/types";
import { mockTourCompanies } from "@/app/data/mockData";
import { AgencyLayout } from "./AgencyLayout";
import { AgencySubscription } from "./AgencySubscription";
import { AgencyOverview } from "./AgencyOverview";
import { AgencyTourManagement } from "./AgencyTourManagement";
import { AgencyBookingManagement } from "./AgencyBookingManagement";
import { AgencyGuideManagement } from "./AgencyGuideManagement";
import { AgencyBookingDetailPage } from "./AgencyBookingDetailPage";
import { AgencyServicesExplorer } from "./AgencyServicesExplorer";
import { AgencySupplierDirectory } from "./AgencySupplierDirectory";
import { BusinessProfileOnboardingPage } from "@/app/components/auth/BusinessProfileOnboardingPage";
import { BusinessAccountContainer } from "@/app/components/agency/BusinessAccountContainer";
import { AgencyFinancePage } from "@/app/components/agency/AgencyFinancePage";
import { AgencyReviewsPage } from "@/app/components/agency/AgencyReviewsPage";
import { AgencyComplaintsPage } from "@/app/components/agency/AgencyComplaintsPage";

import { getAgencyBookingDetail } from "@/app/services/wf05Bookings";
import { toast } from "@/app/lib/notifications";
import type { ItineraryFocus, NotificationDestination } from "@/app/lib/notificationNavigation";

interface AgencyDashboardProps {
  providerGroupRequests?: ProviderGroupReservationRequest[];
  currentUser: User;
  company: TourCompany;
  tours: Tour[];
  bookings: Booking[];
  services?: Service[];
  guides: User[];
  customTourRequests?: CustomTourRequest[];
  allCompanies?: TourCompany[];
  onCreateTour: (tour: Omit<Tour, "id">) => void;
  onEditTour: (tourId: string, tour: Partial<Tour>) => void;
  onDeleteTour: (tourId: string) => void;
  onDuplicateTour?: (tourId:string,name:string)=>Promise<void>;
  onApproveBooking: (bookingId: string) => void;
  onRejectBooking: (bookingId: string, reason?: string) => void;
  onAssignGuide: (bookingId: string, guideId: string) => void;
  onUpdateAssignedGuides?: (bookingId: string, guides: BookingAssignedGuide[]) => void;
  onMarkDepositPaid?: (bookingId: string) => void;
  onMarkFullyPaid?: (bookingId: string) => void;
  onBookingChanged?: (booking: import("@/app/services/wf05Bookings").BookingDto) => void;
  onUpdateBookingPrice?: (bookingId: string, newPrice: number, note?: string) => void | Promise<boolean>;
  onUpdateBookingPassengers?: (bookingId: string, updatedPassengers: any[]) => void;
  onUpdateBookingAgencies?: (bookingId: string, agencies: BookingAgencyShare[]) => void;
  onUpdateAttractionCheckins?: (bookingId: string, checkins: BookingAttractionCheckin[]) => void;
  onUpdateIncidents?: (bookingId: string, incidents: BookingIncident[]) => void;
  onCancelBooking?: (bookingId: string, reason: string) => Promise<boolean>;
  onUpdateCustomRequest?: (id: string, update: Partial<CustomTourRequest>) => void;
  onViewTour?: (tour: Tour) => void;
  onGuidesChanged?: () => void | Promise<void>;
  onLogout?: () => void;
}

export function AgencyDashboard({
  currentUser,
  company,
  tours,
  bookings,
  services = [],
  guides,
  customTourRequests = [],
  allCompanies,
  onCreateTour,
  onEditTour,
  onDeleteTour,
  onDuplicateTour,
  onApproveBooking,
  onRejectBooking,
  onAssignGuide,
  onUpdateAssignedGuides,
  onMarkDepositPaid,
  onMarkFullyPaid,
  onUpdateBookingPrice,
  onBookingChanged,
  onUpdateBookingPassengers,
  onUpdateBookingAgencies,
  onUpdateAttractionCheckins,
  onUpdateIncidents,
  onCancelBooking,
  onUpdateCustomRequest,
  onViewTour,
  onGuidesChanged,
  onLogout,
}: AgencyDashboardProps) {
  const [activeSection, setActiveSection] = useState("overview");
  const [selectedBookingId, setSelectedBookingId] = useState<string | null>(null);
  const [focusedItineraryTab, setFocusedItineraryTab] = useState<ItineraryFocus | null>(null);
  const [notificationFocusVersion, setNotificationFocusVersion] = useState(0);
  const [openInvites, setOpenInvites] = useState<OpenPartnerInvitation[]>([]);
  const loadOpenInvites = () => {
    if (company.status !== "approved") return Promise.resolve();
    return openPartnerInvitations()
      .then(setOpenInvites)
      .catch(() => undefined);
  };
  useEffect(() => {
    if (company.status !== "approved") return;
    void loadOpenInvites();
    const timer = window.setInterval(() => void loadOpenInvites(), 30000);
    const onFocus = () => void loadOpenInvites();
    window.addEventListener("focus", onFocus);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
    };
  }, [company.status, company.id]);

  // Hash routing for reload / Back / Forward
  useEffect(() => {
    const handleHash = () => {
      const match = window.location.hash.match(/^#\/?agency\/([^/?]+)(?:\/([^/?]+))?/);
      if (match) {
        let sec = match[1];
        if (sec === "custom-requests") {
          const reqId = new URLSearchParams(window.location.hash.split("?")[1]).get("requestId");
          if (reqId && customTourRequests.some(r => r.id === reqId && r.targetCompanyId !== company.id)) {
            sec = "co-hosting";
          }
        }
        const bId = sec === "bookings" ? match[2] || null : null;
        const params = new URLSearchParams(window.location.hash.split("?")[1] || "");
        const tab = params.get("tab");
        setActiveSection(sec);
        setSelectedBookingId(bId);
        setFocusedItineraryTab(bId && (tab === "incidents" || tab === "live_checkin") ? tab : null);
        if (bId) setNotificationFocusVersion(v => v + 1);
      }
    };
    handleHash();
    window.addEventListener("hashchange", handleHash);
    return () => window.removeEventListener("hashchange", handleHash);
  }, []);

  // Refresh stale booking details when Agency enters a booking after a Guide's report.
  useEffect(() => {
    if (activeSection !== "bookings" || !selectedBookingId) return;
    const id = Number(selectedBookingId);
    if (!Number.isSafeInteger(id) || id <= 0) return;
    let cancelled = false;
    void getAgencyBookingDetail(id)
      .then((dto) => { if (!cancelled) onBookingChanged?.(dto); })
      .catch((error) => {
        if (!cancelled) toast.error(error instanceof Error
          ? error.message : "Không tải được dữ liệu booking mới nhất.");
      });
    return () => { cancelled = true; };
  }, [activeSection, selectedBookingId, notificationFocusVersion]);

  const companyTours = tours.filter(
    (t) =>
      t.companyId === company.id ||
      t.coHosts?.some((ch) => ch.companyId === company.id)
  );
  const companyBookings = bookings.filter(
    (b) =>
      b.companyId === company.id ||
      b.coHosts?.some((ch) => ch.companyId === company.id) ||
      b.tour?.coHosts?.some((ch) => ch.companyId === company.id)
  );
  const companyGuides = guides.filter(
    (g) => g.companyId === company.id,
  );
  const companyCustomRequests = customTourRequests.filter(
    (r) =>
      r.targetCompanyId === company.id ||
      r.coHosts?.some((ch) => ch.companyId === company.id)
  );
  const mappedOpenInvites = openInvites
    .filter((inv) => !(inv.offerStatus === "selected" && companyCustomRequests.some((r) => r.id === String(inv.requestId))))
    .map(openInvitationToRequest);
  const partnerCustomRequests = [...companyCustomRequests, ...mappedOpenInvites];
  // Yêu cầu mở mới (chưa xem) cũng tính vào chấm đỏ của menu Thiết kế tour.
  const newOpenRequests = useOpenRequestBadge(company.status === "approved");
  const pendingCustomRequestsCount = companyCustomRequests.filter(
    (r) => r.status === "pending" && r.targetCompanyId === company.id,
  ).length + newOpenRequests;

  // Đơn đặt tour đang chờ Agency duyệt (cùng cách đếm với tab "Chờ duyệt" ở trang Đặt tour & Khách).
  const pendingBookingsCount = companyBookings.filter((b) => b.status === "pending").length;

  // Count incoming pending co-host invitations for this company
  const pendingCoHostInvitesCount = countPendingCoHostInvites(partnerCustomRequests,tours,company.id);

  const currentSelectedBooking = selectedBookingId
    ? companyBookings.find((b) => b.id === selectedBookingId) || bookings.find((b) => b.id === selectedBookingId)
    : null;

  const handleNavigateSection = (section: string, destination?: NotificationDestination) => {
    setActiveSection(section);
    if (section === "bookings" && destination?.bookingId) {
      setSelectedBookingId(String(destination.bookingId));
      setFocusedItineraryTab(destination.tab ?? null);
      setNotificationFocusVersion(v => v + 1);
    } else {
      setSelectedBookingId(null);
      setFocusedItineraryTab(null);
    }
    window.location.hash = destination?.href ?? `#/agency/${section}`;
  };

  const renderContent = () => {
    switch (activeSection) {
      case "subscription": return <AgencySubscription />;
      case "overview":
        return (
          <AgencyOverview
            company={company}
            tours={companyTours}
            bookings={companyBookings}
            guides={companyGuides}
            onNavigate={setActiveSection}
          />
        );
      case "tours":
        return (
          <AgencyTourManagement
            tours={companyTours}
            company={company}
            onCreateTour={onCreateTour}
            onEditTour={onEditTour}
            onDeleteTour={onDeleteTour} onDuplicateTour={onDuplicateTour}
          />
        );
      case "bookings":
        if (currentSelectedBooking) {
          return (
            <AgencyBookingDetailPage
              booking={currentSelectedBooking}
              focusItineraryTab={focusedItineraryTab}
              notificationFocusVersion={notificationFocusVersion}
              guides={companyGuides.filter(g => g.guideStatus !== "inactive")}
              companyName={company.name}
              companyId={company.id}
              onBack={() => handleNavigateSection("bookings")}
              onApproveBooking={onApproveBooking}
              onRejectBooking={onRejectBooking}
              onAssignGuide={onAssignGuide}
              onUpdateAssignedGuides={onUpdateAssignedGuides}

              onMarkDepositPaid={onMarkDepositPaid}
              onMarkFullyPaid={onMarkFullyPaid}
              onUpdateBookingPrice={onUpdateBookingPrice}
              onBookingChanged={onBookingChanged}
              onUpdateBookingPassengers={onUpdateBookingPassengers}
              onUpdateBookingAgencies={onUpdateBookingAgencies}
              onUpdateAttractionCheckins={onUpdateAttractionCheckins}
              onUpdateIncidents={onUpdateIncidents}
              onCancelBooking={onCancelBooking}
            />
          );
        }
        return (
          <AgencyBookingManagement
            bookings={companyBookings}
            guides={companyGuides.filter(g => g.guideStatus !== "inactive")}
            companyName={company.name}
            onApproveBooking={onApproveBooking}
            onRejectBooking={onRejectBooking}
            onAssignGuide={onAssignGuide}

            onMarkDepositPaid={onMarkDepositPaid}
            onMarkFullyPaid={onMarkFullyPaid}
            onGenerateContract={(id) => {}}
            onViewBookingDetail={(b) => handleNavigateSection("bookings", {
              section: "bookings", bookingId: Number(b.id), href: `#/agency/bookings/${encodeURIComponent(b.id)}`
            })}
          />
        );
      case "services":
      case "provider-services":
        return (
          <AgencyServicesExplorer
            services={services}
            companyName={company.name}
          />
        );
      case "supplier-directory":
        return (
          <AgencySupplierDirectory key={company.id} />
        );
      case "guides":
        return (
          <AgencyGuideManagement
            companyId={company.id} companyName={company.name}
            onGuidesChanged={onGuidesChanged}
            onNavigateToBookings={() => setActiveSection("bookings")}
            onViewBookingDetail={(id) => { setSelectedBookingId(id); setActiveSection("bookings"); }}
          />
        );
      case "co-hosting":
        return (
          <AgencyDesignWorkspace
            mode="partners"
            onViewBooking={id=>{setSelectedBookingId(id);setActiveSection("bookings");window.location.hash="#/agency/bookings";}}
            services={services}
            requests={partnerCustomRequests}
            company={company}
            tours={companyTours}
            allCompanies={allCompanies || mockTourCompanies}
            onUpdateRequest={async (id, update) => {
              await loadOpenInvites();
              await onUpdateCustomRequest?.(id, update);
            }}
            onCreateTour={onCreateTour}
            onEditTour={onEditTour}
            onViewTour={onViewTour}
          />
        );
      case "custom-requests":
        return (
          <AgencyDesignWorkspace
            mode="customers"
            onViewBooking={id=>{setSelectedBookingId(id);setActiveSection("bookings");window.location.hash="#/agency/bookings";}}
            services={services}
            requests={companyCustomRequests}
            company={company}
            tours={companyTours}
            allCompanies={allCompanies || mockTourCompanies}
            onUpdateRequest={(id, update) => onUpdateCustomRequest?.(id, update)}
            onCreateTour={onCreateTour}
            onEditTour={onEditTour}
            onViewTour={onViewTour}
          />
        );
      
      case "business-account":
        return <BusinessAccountContainer />;

      case "finance":
        return <AgencyFinancePage />;

      case "reviews":
        return <AgencyReviewsPage />;

      case "complaints":
        return <AgencyComplaintsPage />;

      default:
        return null;
    }
  };

  // Nếu doanh nghiệp chưa được duyệt: CHỈ HIỂN THỊ DUY NHẤT TRANG BẮT BUỘC CẬP NHẬT HỒ SƠ
  if (company.status !== "approved") {
    return (
      <BusinessProfileOnboardingPage
        currentUser={currentUser}
        company={company}
        onLogout={onLogout}
      />
    );
  }

  return (
    <AgencyLayout
      activeSection={activeSection}
      onNavigate={handleNavigateSection}
      company={company}
      currentUser={currentUser}
      bookingsBadgeCount={pendingBookingsCount}
      customRequestsBadgeCount={pendingCustomRequestsCount}
      coHostingBadgeCount={pendingCoHostInvitesCount}
      onLogout={onLogout}
    >
      {renderContent()}
    </AgencyLayout>
  );
}

// Backwards compatibility alias
export const CompanyDashboard = AgencyDashboard;
