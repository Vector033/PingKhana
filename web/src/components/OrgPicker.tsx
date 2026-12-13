import { SearchPicker } from "@/components/SearchPicker";
import type { Meta } from "@/lib/api";
import { hrefWith } from "@/lib/filters";

export function OrgPicker({
  current,
  meta,
  base,
}: {
  current: Record<string, string>;
  meta: Meta;
  base: string;
}) {
  const sourceName = (id: string) =>
    meta.sources.find((s) => s.id === id)?.name ?? id;
  const scopeOff = {
    pack: null,
    org: null,
    source: null,
    all: null,
    following: null,
  };
  const href = (change: Record<string, string | null>) =>
    hrefWith(current, change, base);

  return (
    <SearchPicker
      label={
        current.org ??
        (current.source ? sourceName(current.source) : "เลือกสถาบัน / แหล่ง")
      }
      active={Boolean(current.org || current.source)}
      title="เลือกสถาบันหรือแหล่งข่าว"
      placeholder="พิมพ์ชื่อมหาวิทยาลัย หรือองค์กร..."
      groups={[
        {
          title: "สถาบัน / องค์กร",
          items: (meta.orgs ?? []).map((o) => ({
            name: o.name,
            count: o.count,
            href: href({ ...scopeOff, org: o.id }),
            active: current.org === o.id,
          })),
        },
        {
          title: "แหล่งข่าว",
          items: meta.sources.map((s) => ({
            name: s.name,
            meta: s.org,
            href: href({ ...scopeOff, source: s.id }),
            active: current.source === s.id,
          })),
        },
      ]}
      footer={{
        href: "/sources/new",
        label: "+ ไม่พบสถาบันของคุณ? เพิ่มลิงก์แหล่งข่าวใหม่",
      }}
    />
  );
}
