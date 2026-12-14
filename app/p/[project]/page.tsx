import { redirect } from "next/navigation";

export default async function ProjectRoot({ params }: PageProps<"/p/[project]">) {
  const { project } = await params;
  redirect(`/p/${project}/lessons`);
}
