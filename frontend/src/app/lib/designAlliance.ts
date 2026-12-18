import type { TourCoHost } from "../types/index";

// The request's target Agency is the sole lead; a stale second lead is not an invitation.
export function normalizeDesignHosts(hosts: TourCoHost[] | undefined, leadId: string): TourCoHost[] {
  const seen=new Set<string>();
  return (hosts || []).filter(host=>{
    if(!host.companyId || seen.has(host.companyId) || host.role==="lead" && host.companyId!==leadId)return false;
    seen.add(host.companyId);return true;
  }).map(host=>({...host,role:host.companyId===leadId?"lead" as const:"partner" as const}));
}
export const hasDesignPartners=(hosts:TourCoHost[] | undefined) => !!hosts?.some(host=>host.role==="partner" && (host.status==="accepted" || host.status==="pending"));

type Request = {id:string;targetCompanyId:string;archivedAt?:string;status:string;coHosts?:TourCoHost[];openOfferMeta?:{offerId:number}};
type Tour = {id:string;companyId?:string;customRequestId?:string;coHosts?:TourCoHost[]};
export function countPendingCoHostInvites(requests:Request[],tours:Tour[],companyId:string):number {
  const pending=(hosts:TourCoHost[] | undefined)=>hosts?.some(h=>h.companyId===companyId && h.role==="partner" && h.status==="pending");
  const ids=new Set<string>();
  for(const request of requests)if(request.targetCompanyId!==companyId && !request.archivedAt && ["reviewing","designed"].includes(request.status) && pending(normalizeDesignHosts(request.coHosts,request.targetCompanyId)))ids.add(request.openOfferMeta ? `open:${request.openOfferMeta.offerId}` : `request:${request.id}`);
  // Design invitations come from the request API, not a second copy in the tour list.
  for(const tour of tours) {
    const leadId=tour.companyId || tour.coHosts?.find(h=>h.role==="lead")?.companyId;
    if(leadId && !tour.customRequestId && leadId!==companyId && pending(normalizeDesignHosts(tour.coHosts,leadId)))ids.add(`tour:${tour.id}`);
  }
  return ids.size;
}

export const designPartnerStatusLabel = (status: TourCoHost["status"]) => ({
  pending:"Chờ phản hồi", accepted:"Đã tham gia", rejected:"Đã từ chối", revoked:"Đã bị chủ trì gỡ",
  removed:"Đã bị chủ trì gỡ", uninvited:"Chưa mời vào phiên bản này",
}[status]);

// SQL datetime2 UTC values may be serialized without a trailing Z; assume UTC when a time part has no zone.
export function parseUtcTimestamp(value?: string): number {
  if (!value) return Number.NaN;
  const normalized = /(?:T| )\d{2}:\d{2}/.test(value) && !/(?:Z|[+-]\d{2}:\d{2})$/i.test(value)
    ? `${value}Z`
    : value;
  return Date.parse(normalized);
}

export function formatVietnamDesignDate(value?: string): string {
  const time = parseUtcTimestamp(value);
  return Number.isFinite(time)
    ? new Date(time).toLocaleDateString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
    : "—";
}

export function formatVietnamDesignDateTime(value?: string): string {
  const time = parseUtcTimestamp(value);
  return Number.isFinite(time)
    ? new Date(time).toLocaleString("vi-VN", {
        timeZone: "Asia/Ho_Chi_Minh",
        hour: "2-digit",
        minute: "2-digit",
        day: "2-digit",
        month: "2-digit",
        year: "numeric",
      })
    : "—";
}
