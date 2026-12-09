import { cn } from "@/lib/utils";

/**
 * PageHeader — standard top-of-page header for every admin page.
 * Hierarchy: eyebrow (optional) → title → description (optional) + actions slot.
 * Rendered as one card (`admin-page-header`) so title and subtitle sit in a single section.
 */
export default function PageHeader({
  eyebrow,
  title,
  description,
  actions,
  children,
  className,
}) {
  return (
    <div
      className={cn(
        "admin-page-header flex flex-col gap-4 lg:flex-row lg:items-center lg:justify-between",
        className
      )}
    >
      <div className="min-w-0">
        {eyebrow && <p className="just-order-eyebrow">{eyebrow}</p>}
        {title && <h1 className="just-order-title mt-1.5">{title}</h1>}
        {description && <p className="just-order-subtitle mt-1">{description}</p>}
      </div>
      {(actions || children) && (
        <div className="flex flex-wrap items-center gap-2.5">{actions || children}</div>
      )}
    </div>
  );
}
