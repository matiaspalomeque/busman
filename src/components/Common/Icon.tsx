import {
  ArrowLeftRight, Bell, Bookmark, Box, ChartColumn, ChevronDown, ChevronRight,
  CircleCheck, CircleMinus, Download, Ellipsis, Eye, Filter, GitCompareArrows,
  Info, ListOrdered, LoaderCircle, LockKeyhole, Moon, Network, Plus, Radio,
  RefreshCw, Search, Send, Server, Settings, Star, Sun, Trash2, TriangleAlert,
  Redo2, X,
} from "lucide-react";

const icons = {
  queue: ListOrdered,
  topic: Radio,
  subscription: Network,
  settings: Settings,
  refresh: RefreshCw,
  chevronRight: ChevronRight,
  chevronDown: ChevronDown,
  server: Server,
  sun: Sun,
  moon: Moon,
  eye: Eye,
  search: Search,
  move: Redo2,
  trash: Trash2,
  box: Box,
  close: X,
  send: Send,
  loader: LoaderCircle,
  star: Star,
  starFilled: Star,
  plus: Plus,
  bell: Bell,
  bellFilled: Bell,
  alertTriangle: TriangleAlert,
  bookmark: Bookmark,
  chartBar: ChartColumn,
  moreHorizontal: Ellipsis,
  compare: GitCompareArrows,
  swap: ArrowLeftRight,
  info: Info,
  present: CircleCheck,
  missing: CircleMinus,
  filter: Filter,
  download: Download,
  lock: LockKeyhole,
};

export type IconName = keyof typeof icons;

interface IconProps {
  name: IconName;
  size?: number;
  className?: string;
}

export function Icon({ name, size = 16, className }: IconProps) {
  const Glyph = icons[name];
  const filled = name === "starFilled" || name === "bellFilled";
  return <Glyph size={size} strokeWidth={1.8} fill={filled ? "currentColor" : "none"}
    aria-hidden="true" focusable="false" className={className} />;
}
