import { Card, Grid, Table } from 'antd';

export default function ResponsiveTable({ columns, data, rowKey = 'id', loading, onRowClick, compact = false }) {
  const screens = Grid.useBreakpoint();

  if (screens.md) {
    return <Table columns={columns} dataSource={data} rowKey={rowKey} loading={loading}
                  size={compact ? 'small' : undefined}
                  pagination={compact ? false : { pageSize: 20 }}
                  scroll={compact ? undefined : { x: 'max-content' }}
                  onRow={(r) => ({ onClick: () => onRowClick?.(r) })} />;
  }

  const [first, ...rest] = columns;
  const cell = (c, row) => (c.render ? c.render(row[c.dataIndex], row) : row[c.dataIndex]);

  return (
    <div style={{ display: 'grid', gap: 8 }}>
      {data?.map((row) => (
        <Card key={row[rowKey]} size="small" loading={loading} onClick={() => onRowClick?.(row)}>
          <div style={{ fontWeight: 600, marginBottom: 6 }}>{cell(first, row)}</div>
          {rest.map((c) => (
            <div key={c.key || c.dataIndex}
                 style={{ display: 'flex', justifyContent: 'space-between', padding: '2px 0' }}>
              <span style={{ color: '#888' }}>{c.title}</span>
              <span>{cell(c, row)}</span>
            </div>
          ))}
        </Card>
      ))}
    </div>
  );
}