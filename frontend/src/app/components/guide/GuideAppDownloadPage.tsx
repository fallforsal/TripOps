import { useEffect, useState } from "react";
import { Download, Smartphone } from "lucide-react";
import { Button } from "@/app/components/ui/button";
import { apiUrl, http } from "@/app/lib/http";
import homeScreenshot from "@/assets/guide-app/home.webp";
import toursScreenshot from "@/assets/guide-app/tours.webp";
import attendanceScreenshot from "@/assets/guide-app/attendance.webp";
import itineraryScreenshot from "@/assets/guide-app/itinerary.webp";

interface GuideAppAvailability {
  available: boolean;
  sizeBytes: number | null;
}

type DownloadState = "loading" | "unavailable" | "error" | { sizeBytes: number };

const appPath = "/guide/app";
const sizeFormatter = new Intl.NumberFormat("vi-VN", { maximumFractionDigits: 1 });

const screenshots = [
  {
    title: "Theo dõi tour được giao",
    description: "Tìm tour theo tên hoặc mã và lọc theo trạng thái để biết chuyến nào cần chuẩn bị.",
    src: toursScreenshot,
    alt: "Màn hình Tour của tôi với bộ lọc trạng thái và danh sách tour",
  },
  {
    title: "Điểm danh khách",
    description: "Xem danh sách đoàn và ghi nhận khách có mặt, vắng mặt hoặc chưa điểm danh.",
    src: attendanceScreenshot,
    alt: "Màn hình Điểm danh hiển thị số khách và trạng thái từng hành khách mẫu",
  },
  {
    title: "Check-in và check-out",
    description: "Theo dõi từng điểm dừng và ghi nhận lượt đến, lượt rời điểm kèm ảnh.",
    src: itineraryScreenshot,
    alt: "Màn hình Check-in hiển thị các điểm dừng, tiến độ và nút Check-out",
  },
];

export function GuideAppDownloadPage() {
  const [download, setDownload] = useState<DownloadState>("loading");
  const [attempt, setAttempt] = useState(0);

  useEffect(() => {
    const controller = new AbortController();
    http<GuideAppAvailability>(appPath, { signal: controller.signal })
      .then((app) => {
        if (controller.signal.aborted) return;
        setDownload(app?.available && app.sizeBytes ? { sizeBytes: app.sizeBytes } : "unavailable");
      })
      .catch(() => {
        if (!controller.signal.aborted) setDownload("error");
      });

    return () => controller.abort();
  }, [attempt]);

  return (
    <section className="mx-auto max-w-6xl pb-6" aria-labelledby="guide-app-title">
      <div className="grid overflow-hidden rounded-[1.75rem] border border-teal-950 bg-[#082c31] text-white lg:grid-cols-[1.08fr_0.92fr]">
        <div className="self-center px-6 pt-10 pb-4 sm:px-12 sm:pt-14 lg:py-16">
          <p className="mb-4 flex items-center gap-2 text-sm font-semibold text-teal-200">
            <Smartphone aria-hidden="true" className="size-4" /> TripOps Guide cho Android
          </p>
          <h1 id="guide-app-title" className="max-w-xl text-4xl leading-[1.08] font-bold tracking-[-0.04em] sm:text-5xl lg:text-6xl">
            Tải ứng dụng HDV
          </h1>
          <p className="mt-5 max-w-md text-base leading-relaxed text-teal-50/90 sm:text-lg">
            Theo dõi lịch tour, điểm danh khách và cập nhật hành trình ngay trên điện thoại.
          </p>

          <div className="mt-8 space-y-3">
            {typeof download === "object" ? (
              <div className="flex flex-wrap items-center gap-3">
                <Button asChild size="lg" className="h-11 bg-teal-200 text-teal-950 hover:bg-teal-100">
                  <a href={apiUrl(appPath + "/apk")} download="tripops-guide.apk">
                    <Download aria-hidden="true" /> Tải APK Android
                  </a>
                </Button>
                <span className="text-sm text-teal-100">
                  {sizeFormatter.format(download.sizeBytes / (1024 * 1024))} MB
                </span>
              </div>
            ) : (
              <>
                <Button disabled size="lg" className="h-11 bg-teal-200 text-teal-950">
                  <Download aria-hidden="true" /> Tải APK Android
                </Button>
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-teal-50">
                  <p role="status">
                    {download === "loading"
                      ? "Đang kiểm tra bản tải…"
                      : download === "error"
                        ? "Không kiểm tra được bản tải. Vui lòng thử lại."
                        : "Chưa có bản APK để tải."}
                  </p>
                  {download !== "loading" && (
                    <Button variant="link" className="h-auto p-0 text-teal-200 underline" onClick={() => {
                      setDownload("loading");
                      setAttempt((previous) => previous + 1);
                    }}>
                      Kiểm tra lại
                    </Button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>

        <div className="relative isolate grid place-items-center overflow-hidden bg-[radial-gradient(ellipse_at_center,_#207b73_0%,_#114b50_45%,_transparent_75%)] px-6 py-8 lg:py-10">
          <div aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-[25rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-teal-100/20 sm:size-[29rem]" />
          <div aria-hidden="true" className="pointer-events-none absolute top-1/2 left-1/2 -z-10 size-[19rem] -translate-x-1/2 -translate-y-1/2 rounded-full border border-teal-100/20 sm:size-[23rem]" />
          <div className="w-full max-w-[220px] rounded-[1.75rem] bg-slate-950 p-[5px] shadow-2xl ring-1 ring-white/30 sm:max-w-[236px]">
            <img
              src={homeScreenshot}
              alt="Trang chủ TripOps Guide với tour đang diễn ra và lịch dẫn tour"
              width={720}
              height={1600}
              className="block h-auto w-full rounded-[1.45rem]"
            />
          </div>
        </div>
      </div>

      <div className="mt-12 sm:mt-16">
        <h2 className="text-2xl font-bold tracking-tight text-slate-900 sm:text-3xl">Bên trong ứng dụng</h2>
        <p className="mt-2 text-sm text-slate-600">Ảnh chụp từ ứng dụng Android đang chạy với dữ liệu minh họa.</p>
        <div className="mt-6 grid gap-5 md:grid-cols-3">
          {screenshots.map(({ title, description, src, alt }) => (
            <figure key={title} className="overflow-hidden rounded-2xl border border-teal-900/10 bg-white">
              <div className="grid place-items-center border-b border-teal-900/10 bg-[#eaf5f1] px-6 py-7">
                <img
                  src={src}
                  alt={alt}
                  width={720}
                  height={1600}
                  loading="lazy"
                  className="block h-auto w-full max-w-[216px] rounded-2xl border border-teal-900/15 bg-white shadow-md"
                />
              </div>
              <figcaption className="px-5 py-5 sm:px-6">
                <h3 className="text-base font-bold text-slate-900">{title}</h3>
                <p className="mt-1 text-sm leading-relaxed text-slate-600">{description}</p>
              </figcaption>
            </figure>
          ))}
        </div>
      </div>

      <div className="mt-10 rounded-2xl border border-slate-200 bg-white px-6 py-6 sm:px-8">
        <h2 className="text-xl font-bold text-slate-900">Cài đặt trên Android</h2>
        <ol className="mt-3 list-decimal space-y-2 pl-5 text-sm leading-relaxed text-slate-700">
          <li>Mở tệp APK đã tải trên điện thoại Android và làm theo hướng dẫn cài đặt.</li>
          <li>Mở TripOps Guide và đăng nhập bằng tài khoản HDV của bạn.</li>
        </ol>
      </div>
    </section>
  );
}
