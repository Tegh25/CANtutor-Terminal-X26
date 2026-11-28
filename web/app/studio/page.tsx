import type { Metadata } from "next";
import Editor from "../../components/Editor";

export const metadata: Metadata = { title: "Studio — Cut!" };

export default function StudioPage() {
  return (
    <div className="studio">
      <Editor />
    </div>
  );
}
