// Ước tính quãng đường từ nơi khởi hành tới điểm đến để nhắc khách khi đi xa.
// Chỉ để nhắc, KHÔNG cộng vào giá: giá dự kiến chỉ có xe theo ngày, chưa có vé máy bay, tàu hay chi phí đường dài.
import { VIETNAM_PROVINCES } from "../data/vietnamProvinces.ts";

type Point = readonly [lat: number, lng: number];

/** Trung tâm 34 tỉnh/thành (tọa độ gần đúng). */
const PROVINCE_POINTS: Readonly<Record<string, Point>> = {
  HA_NOI: [21.03, 105.85], QUANG_NINH: [20.95, 107.08], LAO_CAI: [22.49, 103.97], TUYEN_QUANG: [21.82, 105.21],
  NINH_BINH: [20.25, 105.97], HAI_PHONG: [20.86, 106.68], CAO_BANG: [22.67, 106.26], THAI_NGUYEN: [21.59, 105.85],
  SON_LA: [21.33, 103.91], DIEN_BIEN: [21.39, 103.02], LAI_CHAU: [22.4, 103.46], LANG_SON: [21.85, 106.76],
  PHU_THO: [21.32, 105.4], BAC_NINH: [21.19, 106.07], HUNG_YEN: [20.65, 106.05], THANH_HOA: [19.81, 105.78],
  NGHE_AN: [18.68, 105.68], HA_TINH: [18.34, 105.91], QUANG_TRI: [16.82, 107.1], HUE: [16.46, 107.59],
  DA_NANG: [16.05, 108.21], QUANG_NGAI: [15.12, 108.8], GIA_LAI: [13.98, 108], DAK_LAK: [12.67, 108.04],
  KHANH_HOA: [12.24, 109.19], LAM_DONG: [11.94, 108.44], TP_HCM: [10.78, 106.7], DONG_NAI: [10.95, 106.82],
  TAY_NINH: [11.31, 106.1], CAN_THO: [10.03, 105.78], AN_GIANG: [10.39, 105.43], DONG_THAP: [10.46, 105.63],
  VINH_LONG: [10.25, 105.97], CA_MAU: [9.18, 105.15],
};

/** Điểm du lịch, tỉnh cũ nằm xa trung tâm tỉnh mới: dùng tọa độ riêng. */
const PLACE_POINTS: readonly (readonly [names: string, point: Point])[] = [
  ["Sa Pa|Sapa|Fansipan", [22.34, 103.84]], ["Hà Giang|Đồng Văn|Mèo Vạc|Lũng Cú", [22.82, 104.98]],
  ["Yên Bái|Mù Cang Chải", [21.85, 104.09]], ["Mộc Châu", [20.85, 104.64]], ["Mai Châu|Hòa Bình", [20.81, 105.34]],
  ["Bắc Kạn|Ba Bể", [22.15, 105.83]], ["Tam Đảo|Vĩnh Phúc", [21.46, 105.64]], ["Móng Cái", [21.53, 107.97]],
  ["Phong Nha|Đồng Hới|Quảng Bình", [17.47, 106.6]], ["Hội An|Cù Lao Chàm|Quảng Nam", [15.88, 108.33]],
  ["Quy Nhơn|Bình Định", [13.77, 109.22]], ["Tuy Hòa|Phú Yên", [13.09, 109.3]], ["Kon Tum|Măng Đen", [14.35, 108]],
  ["Phan Thiết|Mũi Né|Bình Thuận", [10.93, 108.1]], ["Ninh Thuận|Phan Rang|Vĩnh Hy", [11.57, 108.99]],
  ["Đắk Nông|Gia Nghĩa|Tà Đùng", [12, 107.69]], ["Vũng Tàu|Hồ Tràm|Long Hải", [10.35, 107.08]],
  ["Châu Đốc", [10.7, 105.12]], ["Hà Tiên", [10.38, 104.49]], ["Rạch Giá|Kiên Giang", [10.01, 105.08]],
  ["Sóc Trăng", [9.6, 105.97]], ["Bạc Liêu", [9.29, 105.72]], ["Trà Vinh", [9.93, 106.34]], ["Bến Tre", [10.24, 106.38]],
  ["Tiền Giang|Mỹ Tho", [10.36, 106.36]], ["Long An", [10.54, 106.41]], ["Bình Phước", [11.54, 106.9]],
];

const ISLANDS = ["Phú Quốc", "Côn Đảo", "Lý Sơn", "Phú Quý", "Nam Du", "Cô Tô"];

/** Đường bộ dài hơn đường chim bay khoảng 30%. */
const ROAD_FACTOR = 1.3;
const FAR_KM = 250;
const VERY_FAR_KM = 700;

export const LONG_DISTANCE_PRICE_NOTE = "Giá chưa gồm vé máy bay, tàu và chi phí đi lại đường dài (nếu có). Công ty lữ hành sẽ báo cụ thể.";

const fold = (text: string) => ` ${text.normalize("NFD").replace(/\p{M}/gu, "").replace(/đ/g, "d").replace(/Đ/g, "D").toLowerCase().replace(/[^a-z0-9]+/g, " ").trim()} `;
const mentions = (text: string, name: string) => fold(text).includes(fold(name));

function kilometres(a: Point, b: Point) {
  const rad = (deg: number) => (deg * Math.PI) / 180;
  const h = Math.sin(rad(b[0] - a[0]) / 2) ** 2 + Math.cos(rad(a[0])) * Math.cos(rad(b[0])) * Math.sin(rad(b[1] - a[1]) / 2) ** 2;
  return 6371 * 2 * Math.asin(Math.sqrt(h)) * ROAD_FACTOR;
}

/** Điểm đến khách gõ tự do; nhiều nơi thì trả mọi nơi nhận ra được. Không nhận ra thì trả rỗng. */
function destinationPoints(destination: string): Point[] {
  const places = PLACE_POINTS.filter(([names]) => names.split("|").some((n) => mentions(destination, n))).map(([, point]) => point);
  if (places.length) return places;
  return VIETNAM_PROVINCES
    .filter((p) => [p.name.replace(/^TP\.\s*/, ""), ...p.popularDestinations].some((n) => mentions(destination, n)))
    .map((p) => PROVINCE_POINTS[p.code]).filter(Boolean);
}

export interface TravelNotice {
  /** Số ngày nên đi tối thiểu với quãng đường này. */
  minDays: number;
  /** Nhắc khách; tooShort = số ngày đang chọn ít hơn mức nên đi. */
  text: string;
  tooShort: boolean;
}

/** Trả null khi đi gần, chưa chọn nơi khởi hành hoặc không nhận ra điểm đến. */
export function travelNotice(departureCode: string, destination: string, days: number): TravelNotice | null {
  const from = PROVINCE_POINTS[departureCode];
  if (!from || !destination.trim()) return null;
  const island = ISLANDS.find((name) => mentions(destination, name));
  const points = island ? [] : destinationPoints(destination);
  if (!island && !points.length) return null;
  // Đi nhiều nơi: tính tới nơi gần nhất, tránh nhắc quá mức.
  const km = island ? 0 : Math.min(...points.map((p) => kilometres(from, p)));
  if (!island && km < FAR_KM) return null;
  const minDays = !island && km >= VERY_FAR_KM ? 3 : 2;
  const tooShort = days >= 1 && days < minDays;
  const where = island
    ? `${island} là đảo, đoàn cần đi máy bay hoặc tàu.`
    : `Điểm đến cách nơi khởi hành khoảng ${Math.round(km / 50) * 50} km${km >= VERY_FAR_KM ? ", nên đi máy bay hoặc tàu" : ", mất nhiều thời gian đi lại"}.`;
  return { minDays, tooShort, text: `${where}${tooShort ? ` Đi ${days} ngày là quá ngắn, nên đi từ ${minDays} ngày.` : ""}` };
}
