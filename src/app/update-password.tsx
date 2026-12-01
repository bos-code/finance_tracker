import type { RecoveryRouteParams } from "@/features/auth/recovery-links";
import { UpdatePasswordScreen } from "@/screens/auth/update-password-screen";
import * as Linking from "expo-linking";
import { useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";

export default function UpdatePasswordRoute() {
  const routeParams = useLocalSearchParams<RecoveryRouteParams>();
  const [incomingUrl, setIncomingUrl] = useState<string | null>(null);
  const [initialUrlResolved, setInitialUrlResolved] = useState(false);

  useEffect(() => {
    let active = true;

    void Linking.getInitialURL()
      .then((initialUrl) => {
        if (!active) return;
        setIncomingUrl(initialUrl);
        setInitialUrlResolved(true);
      })
      .catch(() => {
        if (!active) return;
        setInitialUrlResolved(true);
      });

    const subscription = Linking.addEventListener("url", ({ url }) => {
      if (!active) return;
      setIncomingUrl(url);
      setInitialUrlResolved(true);
    });

    return () => {
      active = false;
      subscription.remove();
    };
  }, []);

  return (
    <UpdatePasswordScreen
      incomingUrl={incomingUrl}
      initialUrlResolved={initialUrlResolved}
      routeParams={routeParams}
    />
  );
}
