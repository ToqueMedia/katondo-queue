// Active / inactive filter shared by the management screens (soft delete).
// Deactivated records leave the default "Activos" view and stay reachable under
// "Inactivos", where they can be reactivated.

import { Badge, Box, Button, HStack, Text } from '@chakra-ui/react';

export type StatusFilterValue = 'active' | 'inactive' | 'all';

const OPTIONS: { value: StatusFilterValue; label: string }[] = [
  { value: 'active', label: 'Activos' },
  { value: 'inactive', label: 'Inactivos' },
  { value: 'all', label: 'Todos' },
];

export function filterByStatus<T extends { active: boolean }>(rows: T[], status: StatusFilterValue): T[] {
  if (status === 'all') return rows;
  return rows.filter((row) => (status === 'active' ? row.active : !row.active));
}

export function countByStatus<T extends { active: boolean }>(rows: T[]): Record<StatusFilterValue, number> {
  const active = rows.filter((row) => row.active).length;
  return { active, inactive: rows.length - active, all: rows.length };
}

type StatusFilterProps = {
  value: StatusFilterValue;
  onChange: (value: StatusFilterValue) => void;
  counts: Record<StatusFilterValue, number>;
};

export function StatusFilter({ value, onChange, counts }: StatusFilterProps) {
  return (
    <HStack gap={1} bg="gray.50" p={1} borderRadius="8px" w="fit-content" role="tablist" aria-label="Filtrar por estado">
      {OPTIONS.map((option) => {
        const selected = value === option.value;
        const isInactive = option.value === 'inactive';
        return (
          <Button
            key={option.value}
            role="tab"
            aria-selected={selected}
            size="sm"
            variant="ghost"
            px={3}
            borderRadius="6px"
            fontWeight="600"
            bg={selected ? 'white' : 'transparent'}
            shadow={selected ? 'xs' : undefined}
            color={selected ? (isInactive ? 'orange.700' : 'brand.700') : 'gray.600'}
            _hover={{ bg: selected ? 'white' : 'blackAlpha.50' }}
            onClick={() => onChange(option.value)}
          >
            <HStack gap={2}>
              <Text>{option.label}</Text>
              <Badge
                borderRadius="6px"
                colorPalette={isInactive ? (counts.inactive > 0 ? 'orange' : 'gray') : option.value === 'all' ? 'gray' : 'teal'}
              >
                {counts[option.value]}
              </Badge>
            </HStack>
          </Button>
        );
      })}
    </HStack>
  );
}

// Badge used in the "Estado" column
export function StatusBadge({ active, feminine = false }: { active: boolean; feminine?: boolean }) {
  return (
    <Badge colorPalette={active ? 'green' : 'red'}>
      {active ? (feminine ? 'Activa' : 'Activo') : (feminine ? 'Inactiva' : 'Inactivo')}
    </Badge>
  );
}

// "Desactivar" for active rows, a prominent "Reactivar" for inactive ones
export function StatusToggleButton({ active, onClick }: { active: boolean; onClick: () => void }) {
  return active ? (
    <Button size="sm" variant="ghost" onClick={onClick}>Desactivar</Button>
  ) : (
    <Button size="sm" variant="solid" colorPalette="green" onClick={onClick}>Reactivar</Button>
  );
}

// Empty state for a filter that matches nothing (the list itself is not empty)
export function StatusEmpty({ status }: { status: StatusFilterValue }) {
  return (
    <Box p={6}>
      <Text color="gray.500">
        {status === 'inactive' ? 'Nenhum registo inactivo.' : status === 'active' ? 'Nenhum registo activo.' : 'Nenhum registo.'}
      </Text>
    </Box>
  );
}
