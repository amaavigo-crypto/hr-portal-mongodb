# Hiring admin UX redesign

Branch-only UI changes inspired by approved mockups. Existing backend APIs and approvals are retained. Navigation, dashboard, pipeline, weekly interview agenda, applicant inbox, settings, candidate-scoped offers and joining readiness have been updated. Existing job and onboarding document forms remain in use. No new automated actions are enabled by default. The weekly agenda is not a drag-and-drop scheduling grid. Verify role permissions, offer approvals, calendar refresh, onboarding, responsive layout, and all existing hiring workflows on staging before merging.

## Horizontal navigation revision

The compact shared purple sidebar shows Hiring once. Permission-aware hiring sections are now in a horizontally scrollable, sticky tab bar. Overview metrics come from existing authenticated endpoints; stage tiles show current stages (not historical conversion rates). Jobs table uses visible requisitions and rechecks view/create permission when opening from the dashboard. The dashboard offers CSV export of visible published jobs. No sample metrics or invented stage trends are used. Other modules keep their existing section navigation; the shared sidebar styling is refreshed. Browser acceptance and the full build are required before merging.
