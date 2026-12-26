import { useEffect, useState } from "preact/hooks";
import { schema } from "@database/dto";
export default function Form() {
  const [state, set] = useState("ssr");
  useEffect(() => set("ready"), []);
  return (
    <>
      <input
        onInput={(e) =>
          set(
            schema.safeParse({ name: e.currentTarget.value }).success
              ? "valid"
              : "invalid",
          )}
      />
      <output>{state}</output>
    </>
  );
}
