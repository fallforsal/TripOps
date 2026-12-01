using Microsoft.EntityFrameworkCore;
using Microsoft.EntityFrameworkCore.Infrastructure;
using Microsoft.EntityFrameworkCore.Metadata;
using TripOps.Data;

using var db = new TripOpsDbContext(new DbContextOptionsBuilder<TripOpsDbContext>()
    .UseSqlServer("Server=.;Database=SchemaContract;Integrated Security=True").Options);
var tables = db.GetService<IDesignTimeModel>().Model.GetRelationalModel().Tables.OrderBy(t => t.Name).ToArray();
var lines = new List<string> { "// TripOps database schema, generated from the EF Core design-time model.", "// Regenerate: dotnet run --project scripts/SchemaDoc", "" };
foreach (var table in tables)
{
    lines.Add($"Table {table.Name} {{");
    foreach (var column in table.Columns.OrderBy(c => c.Name))
        lines.Add($"  {column.Name} {column.StoreType}{(column.IsNullable ? "" : " [not null]")}");
    lines.Add("}");
    lines.Add("");
}
var output = Path.GetFullPath(Path.Combine(AppContext.BaseDirectory, "../../../../../database.md"));
File.WriteAllLines(output, lines);
Console.WriteLine($"Wrote {tables.Length} tables, {tables.Sum(t => t.Columns.Count())} columns to {output}");
