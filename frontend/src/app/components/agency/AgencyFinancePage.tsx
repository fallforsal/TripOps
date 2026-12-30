import { useEffect, useState } from "react";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/app/components/ui/tabs";
import { AgencyLiabilityPanel } from "@/app/components/agency/AgencyLiabilityPanel";
import { AgencyPayoutPanel } from "@/app/components/agency/AgencyPayoutPanel";
import { AgencyRefundHistory } from "@/app/components/agency/AgencyRefundHistory";

/**
 * "Thu chi & Hoàn tiền" — gộp tiền quyết toán tour (trước ở Hồ sơ doanh nghiệp), ký quỹ & công nợ, và lịch sử hoàn tiền cho khách
 * (UC-068/UC-069, trước chỉ xem được trong chi tiết từng booking).
 */
const TABS = ["payouts", "liabilities", "refunds"];
const tabFromHash = () => {
  const tab = new URLSearchParams(window.location.hash.split("?")[1] || "").get("tab");
  return tab && TABS.includes(tab) ? tab : "payouts";
};

export function AgencyFinancePage() {
  // #/agency/finance?tab=liabilities: mở thẳng tab Ký quỹ & công nợ (từ thông báo, từ payOS trả về, khi xin hủy tour).
  const [tab, setTab] = useState(tabFromHash);
  useEffect(() => {
    const sync = () => setTab(tabFromHash());
    window.addEventListener("hashchange", sync);
    return () => window.removeEventListener("hashchange", sync);
  }, []);
  return (
    <div className="w-full pb-10">
      <Tabs value={tab} onValueChange={setTab} className="space-y-4">
        <TabsList className="w-full justify-start border-b rounded-none bg-transparent h-auto p-0 mb-2 space-x-6">
          <TabsTrigger
            value="payouts"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-[#075985] data-[state=active]:bg-transparent data-[state=active]:shadow-none px-0 py-2 font-medium"
          >
            Tiền nhận từ tour
          </TabsTrigger>
          <TabsTrigger
            value="liabilities"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-[#075985] data-[state=active]:bg-transparent data-[state=active]:shadow-none px-0 py-2 font-medium"
          >
            Ký quỹ &amp; công nợ
          </TabsTrigger>
          <TabsTrigger
            value="refunds"
            className="rounded-none border-b-2 border-transparent data-[state=active]:border-[#075985] data-[state=active]:bg-transparent data-[state=active]:shadow-none px-0 py-2 font-medium"
          >
            Hoàn tiền cho khách
          </TabsTrigger>
        </TabsList>
        <TabsContent value="payouts" className="mt-0">
          <AgencyPayoutPanel />
        </TabsContent>
        <TabsContent value="liabilities" className="mt-0">
          <AgencyLiabilityPanel />
        </TabsContent>
        <TabsContent value="refunds" className="mt-0">
          <AgencyRefundHistory />
        </TabsContent>
      </Tabs>
    </div>
  );
}
