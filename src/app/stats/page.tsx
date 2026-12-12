import type { Metadata } from "next";
import { StatsScreen } from "@/components/stats-screen";

export const metadata: Metadata = { title: "Statystyki" };

export default function StatisticsPage() {
  return <StatsScreen />;
}
