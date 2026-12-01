import React from 'react';
import { cn } from '@/src/lib/utils';

interface CompanyLogoProps {
  companyName?: string;
  size?: 'sm' | 'md' | 'lg';
  className?: string;
}

export const CompanyLogo: React.FC<CompanyLogoProps> = ({
  companyName = 'شركة سفاري لحلول الاعمال',
  size = 'md',
  className,
}) => {
  const iconDim = size === 'sm' ? 'h-9 w-9' : size === 'lg' ? 'h-14 w-14' : 'h-11 w-11';
  const textSize = size === 'sm' ? 'text-base' : size === 'lg' ? 'text-xl sm:text-2xl' : 'text-lg';

  return (
    <div className={cn('inline-flex items-center gap-3', className)}>
      <div
        className={cn(
          'flex shrink-0 items-center justify-center rounded-xl bg-[#0F2744] text-white shadow-sm',
          iconDim
        )}
        aria-hidden="true"
      >
        <svg viewBox="0 0 40 40" className="h-6 w-6" fill="none" xmlns="http://www.w3.org/2000/svg">
          <path
            d="M20 4L33 11.5V28.5L20 36L7 28.5V11.5L20 4Z"
            stroke="currentColor"
            strokeWidth="2.2"
            strokeLinejoin="round"
          />
          <path
            d="M14.5 23.5L18.5 27.5L26.5 16.5"
            stroke="#FBBF24"
            strokeWidth="2.6"
            strokeLinecap="round"
            strokeLinejoin="round"
          />
          <circle cx="20" cy="11.5" r="1.8" fill="#FBBF24" />
        </svg>
      </div>
      <span className={cn('font-bold tracking-tight text-[#0F2744] whitespace-nowrap', textSize)}>
        {companyName}
      </span>
    </div>
  );
};
