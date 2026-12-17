// Shared design-system components. Each one is reviewed on /ui-kit before
// screens are migrated to it.
export { Button, IconButton, buttonClasses } from './Button'
export type {
  ButtonProps,
  ButtonSize,
  ButtonVariant,
  IconButtonProps,
} from './Button'
export { AppLink, isPlainLeftClick, openInNewTab } from './AppLink'
export type { AppLinkProps } from './AppLink'
export { Input, Textarea, SearchInput } from './Input'
export type { InputProps, SearchInputProps, TextareaProps } from './Input'
export { Field } from './Field'
export type { FieldControlProps, FieldProps } from './Field'
export { Badge, MovementBadge, WorkshopPurposeBadge } from './Badge'
export type { BadgeProps, BadgeTone } from './Badge'
export { Select } from './Select'
export { MultiSelect } from './MultiSelect'
export type { MultiSelectOption, MultiSelectProps } from './MultiSelect'
export type { SelectOption, SelectProps } from './Select'
export { ConfirmDialog, Dialog, useConfirm } from './Dialog'
export type { ConfirmDialogProps, ConfirmOptions, DialogProps } from './Dialog'
export {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from './DropdownMenu'
export type { DropdownMenuItemProps } from './DropdownMenu'
export {
  PRIMARY_ACTIVE_TRIGGER,
  Tabs,
  TabsContent,
  TabsList,
  TabsTrigger,
} from './Tabs'
export type { TabsListProps, TabsVariant } from './Tabs'
export { DataTable } from './DataTable'
export type {
  DataTableAlign,
  DataTableColumn,
  DataTableProps,
  DataTableSize,
  DataTableSort,
  DataTableSortDirection,
} from './DataTable'
export { Card, SectionHeader } from './Card'
export type { CardProps, SectionHeaderProps } from './Card'
export { StatCard } from './StatCard'
export { FigureCard, toneBox, toneInk } from './FigureCard'
export type { FigureCardProps, FigureTone } from './FigureCard'
export type { StatCardAccent } from './StatCard'
export type { StatCardProps, StatCardTone } from './StatCard'
export { PhotoGallery } from './PhotoGallery'
export type {
  PhotoGalleryItem,
  PhotoGalleryItemStatus,
  PhotoGalleryProps,
} from './PhotoGallery'
export { Checkbox } from './Checkbox'
export type { CheckboxProps } from './Checkbox'
export { Switch } from './Switch'
export type { SwitchProps } from './Switch'
export { RadioGroup, RadioGroupItem } from './RadioGroup'
export type { RadioGroupItemProps, RadioGroupProps } from './RadioGroup'
export { ToastProvider, useOptionalToast, useToast } from './Toast'
export type { ToastAction, ToastOptions, ToastTone } from './Toast'
export { EmptyState } from './EmptyState'
export type { EmptyStateProps } from './EmptyState'
export { ErrorState } from './ErrorState'
export type { ErrorStateProps } from './ErrorState'
export { Skeleton } from './Skeleton'
export type { SkeletonProps, SkeletonVariant } from './Skeleton'
export { Spinner } from './Spinner'
export type { SpinnerProps, SpinnerSize } from './Spinner'
export { InfoRow } from './InfoRow'
export type { InfoRowProps } from './InfoRow'
export { DescriptionList } from './DescriptionList'
export type {
  DescriptionListItem,
  DescriptionListProps,
} from './DescriptionList'
export { BackButton, PageHeader } from './PageHeader'
export type { BackButtonProps, PageHeaderProps } from './PageHeader'
export {
  Breadcrumbs,
  PageTrailBar,
  PageTrailProvider,
  usePageTrail,
} from './PageTrail'
export type { PageTrailBarProps, PageTrailValue } from './PageTrail'
// Named FloatingPopover.tsx because `popover.ts` (shared floating-panel classes)
// already exists and the two names collide on case-insensitive filesystems.
export {
  Popover,
  PopoverAnchor,
  PopoverClose,
  PopoverContent,
  PopoverTrigger,
} from './FloatingPopover'
export { Tooltip } from './Tooltip'
export type { TooltipProps } from './Tooltip'
export { DatePicker } from './DatePicker'
export type { DatePickerProps } from './DatePicker'
export { DateRangeFilter } from './DateRangeFilter'
export type {
  DateRangeFilterProps,
  DateRangePreset,
  DateRangeValue,
} from './DateRangeFilter'
export { Lightbox } from './Lightbox'
export type { LightboxItem, LightboxProps } from './Lightbox'
export { MiniTable, MiniTableGrid } from './MiniTable'
export type { MiniTableGridProps, MiniTableProps } from './MiniTable'
export { Notice, alertTypeTone } from './Notice'
export type { AlertType, NoticeProps, NoticeSize, NoticeTone } from './Notice'
export { DetailHeader } from './DetailHeader'
export type { DetailHeaderProps } from './DetailHeader'
export { InfoGrid, InfoGridSection } from './InfoGrid'
export type {
  InfoGridItem,
  InfoGridProps,
  InfoGridSectionProps,
} from './InfoGrid'
export { RiyalSign } from './RiyalSign'
export { WhatsAppIcon } from './WhatsAppIcon'
export { cn } from './cn'
export { CopyButton } from './CopyButton'
export type { CopyButtonProps } from './CopyButton'
