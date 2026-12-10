import csv
import io
import json


def capture_csv(evaluate, button_id):
    export = evaluate("""(async()=>{
        let blob, filename;
        const createURL=URL.createObjectURL, click=HTMLAnchorElement.prototype.click;
        try {
            URL.createObjectURL=value=>{blob=value;return 'blob:csv-test';};
            HTMLAnchorElement.prototype.click=function(){filename=this.download;};
            $(%s).click();
        } finally {
            URL.createObjectURL=createURL;
            HTMLAnchorElement.prototype.click=click;
        }
        if(!blob)throw new Error('No CSV was generated');
        return {filename,csv:await blob.text(),type:blob.type};
    })()""" % json.dumps(button_id))
    assert export['type'].startswith('text/csv'), export['type']
    records = list(csv.DictReader(io.StringIO(export['csv'].lstrip('\ufeff'))))
    assert records and all(None not in row and None not in row.values() for row in records)
    return export['filename'], records
