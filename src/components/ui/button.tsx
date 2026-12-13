import * as React from "react";
import { Slot } from "@radix-ui/react-slot";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

/**
 * Button — Apple control metrics.
 *
 * - radius: `--radius-md` (6px), the control radius;
 * - hit area: never below 28x28 (sm = 32px, default = 36px);
 * - type: `text-body` 13px, `text-footnote` 12px for the dense size;
 * - inline icons are pinned to 16px;
 * - motion: `transition-standard` (0.2s Apple curve), declared here —
 *   there is no global transition rule;
 * - focus: no ring here. The single baseline `:focus-visible` halo in
 *   `index.css` owns it.
 */
const buttonVariants = cva(
  "inline-flex select-none items-center justify-center gap-2 whitespace-nowrap rounded-md text-body font-medium tracking-[-0.005em] transition-standard active:translate-y-px disabled:pointer-events-none disabled:translate-y-0 disabled:opacity-50 [&_svg]:pointer-events-none [&_svg]:size-4 [&_svg]:shrink-0",
  {
    variants: {
      variant: {
        default:
          "bg-primary text-primary-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.2),0_1px_2px_rgba(18,43,78,0.2),0_8px_18px_-14px_var(--primary-glow)] hover:bg-primary/92 hover:shadow-[inset_0_1px_0_rgba(255,255,255,0.24),0_2px_4px_rgba(18,43,78,0.18),0_10px_22px_-14px_var(--primary-glow)]",
        destructive:
          "bg-destructive text-destructive-foreground shadow-[inset_0_1px_0_rgba(255,255,255,0.16),0_1px_2px_rgba(90,20,20,0.14)] hover:bg-destructive/90",
        outline:
          "border border-material-hairline bg-material-panel shadow-[inset_0_1px_0_var(--hairline-top),0_1px_2px_rgba(18,33,54,0.04)] hover:border-border-strong hover:bg-accent/45 hover:text-accent-foreground",
        secondary:
          "bg-secondary text-secondary-foreground hover:bg-secondary/80",
        ghost: "hover:bg-accent hover:text-accent-foreground",
        link: "text-primary underline-offset-4 hover:underline",
      },
      size: {
        default: "h-9 px-4 py-2",
        sm: "h-8 px-3 text-footnote",
        lg: "h-10 px-6",
        icon: "h-9 w-9",
      },
    },
    defaultVariants: {
      variant: "default",
      size: "default",
    },
  },
);

export interface ButtonProps
  extends React.ButtonHTMLAttributes<HTMLButtonElement>,
    VariantProps<typeof buttonVariants> {
  asChild?: boolean;
}

const Button = React.forwardRef<HTMLButtonElement, ButtonProps>(
  ({ className, variant, size, asChild = false, ...props }, ref) => {
    const Comp = asChild ? Slot : "button";
    return (
      <Comp
        className={cn(buttonVariants({ variant, size, className }))}
        ref={ref}
        {...props}
      />
    );
  },
);
Button.displayName = "Button";

export { Button, buttonVariants };
