import { useEffect, useState } from "react";
import { Dashboard } from "@/components/dashboard/Dashboard";
import type { Project } from "@transcriptcut/shared/types/project";
import { api } from "@/lib/api";

export function DashboardRoute() {
  const [projects, setProjects] = useState<Project[] | null>(null);

  useEffect(() => {
    let cancelled = false;
    api
      .get<{ projects: Project[] }>("/api/projects")
      .then((data) => {
        if (!cancelled) setProjects(data.projects);
      })
      .catch((err) => console.error("Failed to load projects:", err));
    return () => {
      cancelled = true;
    };
  }, []);

  if (projects === null) {
    return <div className="flex h-screen items-center justify-center text-sm text-muted-foreground">Loading…</div>;
  }

  return <Dashboard initialProjects={projects} />;
}
