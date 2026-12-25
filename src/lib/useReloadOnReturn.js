import { useContext, useEffect, useRef } from "react";
import { TabActiveContext } from "../components/ui/PageHeader";

// Tab yang sudah dibuka tetap hidup di belakang layar, jadi datanya bisa basi setelah ada perubahan di tab lain.
// Panggil `reload` setiap kali tab ini dibuka KEMBALI (bukan saat pertama tampil); filter dan centang tidak disentuh.
export default function useReloadOnReturn(reload) {
  const active = useContext(TabActiveContext);
  const was = useRef(active);
  useEffect(() => {
    if (active && !was.current) reload();
    was.current = active;
  }, [active, reload]);
}
