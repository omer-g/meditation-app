import React from 'react';
import { List, ListProps, ThemeIconProps } from '@mantine/core';

interface AccentListProps extends ListProps {
  bulletSize?: number;
  bulletColor?: ThemeIconProps['color'];
}

export const AccentList: React.FC<AccentListProps> = ({
  children,
  // Accepted for backwards compatibility; no longer used now that lists
  // render with default bullets (they align correctly on multiline items).
  bulletSize: _bulletSize,
  bulletColor: _bulletColor,
  ...props
}) => {
  return (
    <List className="teal-markers" {...props}>
      {children}
    </List>
  );
};
