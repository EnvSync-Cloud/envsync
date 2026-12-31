import { Button } from "@/components/ui/button";
import { Empty } from "@/components/ui/states";

export const NoMatch = ({ title, onClear }: { title: string; onClear: () => void }) => (
  <Empty icon="Search" title={title} action={<Button onClick={onClear}>Clear the search</Button>} />
);
