import { ProtectedRoute } from "@/components/auth/protected-route";
import { ReconciliationScreen } from "@/screens";

export default function ReconciliationRoute() {
  return (
    <ProtectedRoute>
      <ReconciliationScreen />
    </ProtectedRoute>
  );
}
