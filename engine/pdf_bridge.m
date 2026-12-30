/**
 * [INPUT]: PDFKit 页面和签名缓存目录。
 * [OUTPUT]: 提供分页索引、高清单页与缩略图的 C 接口。
 * [POS]: 供 pages.blood 调用。统一文字与图像坐标。
 * [PROTOCOL]: Update this header on change, then check AGENTS.md
 */
#import <Foundation/Foundation.h>
#import <PDFKit/PDFKit.h>
#import <CoreGraphics/CoreGraphics.h>
#import <ImageIO/ImageIO.h>
#import <AppKit/AppKit.h>

static NSData *renderPageToJpegData(PDFPage *page, CGFloat targetWidth, CGFloat quality) {
    NSRect bounds = [page boundsForBox:kPDFDisplayBoxCropBox];
    if (bounds.size.width <= 0 || bounds.size.height <= 0) {
        bounds = [page boundsForBox:kPDFDisplayBoxMediaBox];
    }
    CGFloat w = bounds.size.width > 0 ? bounds.size.width : 800.0;
    CGFloat h = bounds.size.height > 0 ? bounds.size.height : 600.0;

    CGFloat scale = targetWidth / w;
    if (targetWidth > 500.0) {
        if (scale < 1.5) scale = 1.5;
        if (scale > 3.0) scale = 3.0;
    } else {
        if (scale < 0.14) scale = 0.14;
        if (scale > 0.45) scale = 0.45;
    }

    size_t pxW = (size_t)MAX(1.0, round(w * scale));
    size_t pxH = (size_t)MAX(1.0, round(h * scale));

    CGColorSpaceRef cs = CGColorSpaceCreateDeviceRGB();
    CGContextRef ctx = CGBitmapContextCreate(
        NULL, pxW, pxH, 8, pxW * 4, cs,
        kCGImageAlphaNoneSkipLast | kCGBitmapByteOrder32Big
    );
    CGColorSpaceRelease(cs);
    if (!ctx) return nil;

    // White paper background
    CGContextSetRGBFillColor(ctx, 1.0, 1.0, 1.0, 1.0);
    CGContextFillRect(ctx, CGRectMake(0, 0, pxW, pxH));

    CGContextSetInterpolationQuality(ctx, kCGInterpolationHigh);
    CGContextSetShouldAntialias(ctx, true);
    CGContextSetShouldSmoothFonts(ctx, true);

    CGContextSaveGState(ctx);
    CGContextScaleCTM(ctx, scale, scale);
    CGContextTranslateCTM(ctx, -bounds.origin.x, -bounds.origin.y);
    [page drawWithBox:kPDFDisplayBoxCropBox toContext:ctx];
    CGContextRestoreGState(ctx);

    CGImageRef cgImg = CGBitmapContextCreateImage(ctx);
    CGContextRelease(ctx);
    if (!cgImg) return nil;

    NSMutableData *jpegData = [NSMutableData data];
    CGImageDestinationRef dest = CGImageDestinationCreateWithData(
        (__bridge CFMutableDataRef)jpegData,
        CFSTR("public.jpeg"),
        1,
        NULL
    );
    if (dest) {
        NSDictionary *opts = @{ (__bridge NSString *)kCGImageDestinationLossyCompressionQuality: @(quality) };
        CGImageDestinationAddImage(dest, cgImg, (__bridge CFDictionaryRef)opts);
        CGImageDestinationFinalize(dest);
        CFRelease(dest);
    }
    CGImageRelease(cgImg);
    return jpegData;
}

static NSArray<NSDictionary *> *extractTextBlocks(PDFPage *page, NSInteger pageNum) {
    NSRect bounds = [page boundsForBox:kPDFDisplayBoxCropBox];
    if (bounds.size.width <= 0 || bounds.size.height <= 0) {
        bounds = [page boundsForBox:kPDFDisplayBoxMediaBox];
    }
    CGFloat w = bounds.size.width > 0 ? bounds.size.width : 1.0;
    CGFloat h = bounds.size.height > 0 ? bounds.size.height : 1.0;

    NSString *fullText = page.string;
    if (!fullText || fullText.length == 0) {
        return @[];
    }

    PDFSelection *whole = [page selectionForRange:NSMakeRange(0, fullText.length)];
    NSArray<PDFSelection *> *lines = [whole selectionsByLine];
    NSMutableArray<NSDictionary *> *blocks = [NSMutableArray arrayWithCapacity:lines.count];

    NSInteger idx = 0;
    NSCharacterSet *trimSet = [NSCharacterSet whitespaceAndNewlineCharacterSet];
    for (PDFSelection *lineSel in lines) {
        NSString *rawStr = lineSel.string ?: @"";
        // Strip Unicode Object Replacement Character (U+FFFC) produced by embedded images
        NSString *cleaned = [rawStr stringByReplacingOccurrencesOfString:@"\uFFFC" withString:@""];
        NSString *txt = [cleaned stringByTrimmingCharactersInSet:trimSet];
        if (!txt || txt.length == 0) continue;

        NSRect r = [lineSel boundsForPage:page];
        if (r.size.width <= 0.5 || r.size.height <= 0.5) continue;

        // Convert PDF bottom-left origin -> web top-left percentage coordinates (0..100)
        CGFloat xPct = ((r.origin.x - bounds.origin.x) / w) * 100.0;
        CGFloat yTop = bounds.size.height - ((r.origin.y - bounds.origin.y) + r.size.height);
        CGFloat yPct = (yTop / h) * 100.0;
        CGFloat wPct = (r.size.width / w) * 100.0;
        CGFloat hPct = (r.size.height / h) * 100.0;

        if (xPct < 0) xPct = 0;
        if (yPct < 0) yPct = 0;
        if (xPct + wPct > 100.0) wPct = 100.0 - xPct;
        if (yPct + hPct > 100.0) hPct = 100.0 - yPct;

        // Skip full-page phantom boxes that would block clicks on real text underneath
        if (wPct > 92.0 && hPct > 92.0) continue;

        idx += 1;
        [blocks addObject:@{
            @"id": [NSString stringWithFormat:@"p%ld-b%ld", (long)pageNum, (long)idx],
            @"x": @(round(xPct * 100.0) / 100.0),
            @"y": @(round(yPct * 100.0) / 100.0),
            @"w": @(round(wPct * 100.0) / 100.0),
            @"h": @(round(hPct * 100.0) / 100.0),
            @"text": txt,
        }];
    }
    return blocks;
}

static int writeJsonDict(NSDictionary *dict, NSString *outPath) {
    NSError *err = nil;
    NSData *jsonData = [NSJSONSerialization dataWithJSONObject:dict options:0 error:&err];
    if (!jsonData || err) return -2;
    if (![jsonData writeToFile:outPath atomically:YES]) return -3;
    return 0;
}

static NSString *jpegURI(NSData *data) {
    if (!data.length) return @"";
    return [@"data:image/jpeg;base64," stringByAppendingString:[data base64EncodedStringWithOptions:0]];
}

static NSDictionary *loadPage(NSString *pdfPath, NSString *cacheDir, NSInteger number, PDFDocument *doc) {
    NSString *base = [cacheDir stringByAppendingPathComponent:[NSString stringWithFormat:@"page_%ld", (long)number]];
    NSString *imagePath = [base stringByAppendingString:@".jpg"];
    NSString *textPath = [base stringByAppendingString:@"_blocks.json"];
    NSData *image = [NSData dataWithContentsOfFile:imagePath];
    NSData *json = [NSData dataWithContentsOfFile:textPath];
    NSArray *blocks = json ? [NSJSONSerialization JSONObjectWithData:json options:0 error:NULL] : nil;
    if (![blocks isKindOfClass:NSArray.class]) blocks = nil;

    if (!image.length || !blocks) {
        if (!doc) doc = [[PDFDocument alloc] initWithURL:[NSURL fileURLWithPath:pdfPath]];
        if (number < 1 || number > (NSInteger)doc.pageCount) return nil;
        PDFPage *page = [doc pageAtIndex:number - 1];
        if (!page) return nil;
        if (!image.length) {
            image = renderPageToJpegData(page, 2200.0, 0.90);
            if (!image.length) return nil;
            [image writeToFile:imagePath atomically:YES];
        }
        if (!blocks) {
            blocks = extractTextBlocks(page, number);
            NSData *data = [NSJSONSerialization dataWithJSONObject:blocks options:0 error:NULL];
            [data writeToFile:textPath atomically:YES];
        }
    }
    return @{@"ok": @YES, @"page": @(number), @"image": jpegURI(image), @"blocks": blocks};
}

int32_t doc_pdf_init(const char *pdf_path_c, const char *cache_dir_c, const char *out_json_c, int32_t max_pages) {
    @autoreleasepool {
        if (!pdf_path_c || !cache_dir_c || !out_json_c) return -1;
        NSString *pdfPath = [NSString stringWithUTF8String:pdf_path_c];
        NSString *cacheDir = [NSString stringWithUTF8String:cache_dir_c];
        NSString *outJson = [NSString stringWithUTF8String:out_json_c];
        NSString *indexPath = [cacheDir stringByAppendingPathComponent:@"dimensions.plist"];
        NSArray *sizes = [NSArray arrayWithContentsOfFile:indexPath];
        PDFDocument *doc = nil;
        if (!sizes.count) {
            doc = [[PDFDocument alloc] initWithURL:[NSURL fileURLWithPath:pdfPath]];
            if (!doc.pageCount) return -10;
            NSMutableArray *dimensions = [NSMutableArray array];
            [dimensions addObject:@(doc.pageCount)];
            NSInteger limit = MIN((NSInteger)doc.pageCount, max_pages);
            for (NSInteger i = 0; i < limit; i++) {
                PDFPage *page = [doc pageAtIndex:i];
                NSRect bounds = [page boundsForBox:kPDFDisplayBoxCropBox];
                if (NSIsEmptyRect(bounds)) bounds = [page boundsForBox:kPDFDisplayBoxMediaBox];
                [dimensions addObject:@{@"page": @(i + 1),
                                        @"width": @(round(bounds.size.width * 10.0) / 10.0),
                                        @"height": @(round(bounds.size.height * 10.0) / 10.0)}];
            }
            [dimensions writeToFile:indexPath atomically:YES];
            sizes = dimensions;
        }
        NSDictionary *first = loadPage(pdfPath, cacheDir, 1, doc);
        if (!first || sizes.count < 2) return -10;
        NSMutableArray *pages = [sizes mutableCopy];
        NSNumber *totalPages = pages.firstObject;
        [pages removeObjectAtIndex:0];
        NSMutableDictionary *cover = [pages[0] mutableCopy];
        cover[@"blocks"] = first[@"blocks"];
        cover[@"blocksLoaded"] = @YES;
        pages[0] = cover;
        return writeJsonDict(@{
            @"totalPages": totalPages, @"truncated": @(totalPages.integerValue > (NSInteger)pages.count),
            @"pdfPath": pdfPath, @"cacheDir": cacheDir, @"firstPageImage": first[@"image"], @"pages": pages
        }, outJson);
    }
}

int32_t doc_pdf_render_page(const char *pdf_path_c, const char *cache_dir_c, int32_t page_num, const char *out_json_c) {
    @autoreleasepool {
        if (!pdf_path_c || !cache_dir_c || !out_json_c || page_num < 1) return -1;
        NSDictionary *page = loadPage(@(pdf_path_c), @(cache_dir_c), page_num, nil);
        return page ? writeJsonDict(page, @(out_json_c)) : -10;
    }
}

int32_t doc_pdf_thumbs(const char *pdf, const char *cache, int32_t start, const char *output) {
    @autoreleasepool {
        if (!pdf || !cache || !output || start < 1) return -1;
        PDFDocument *doc = [[PDFDocument alloc] initWithURL:[NSURL fileURLWithPath:@(pdf)]];
        if (!doc.pageCount) return -10;
        NSMutableArray *items = [NSMutableArray array];
        NSInteger end = MIN((NSInteger)doc.pageCount, (NSInteger)start + 11);
        for (NSInteger number = start; number <= end; number++) {
            @autoreleasepool {
                NSString *name = [NSString stringWithFormat:@"thumb_%ld.jpg", (long)number];
                NSString *file = [@(cache) stringByAppendingPathComponent:name];
                NSData *image = [NSData dataWithContentsOfFile:file];
                if (!image.length) {
                    image = renderPageToJpegData([doc pageAtIndex:number - 1], 160.0, 0.65);
                    if (image.length) [image writeToFile:file atomically:YES];
                }
                [items addObject:@{@"page": @(number), @"thumb": jpegURI(image)}];
            }
        }
        return writeJsonDict(@{@"ok": @YES, @"items": items}, @(output));
    }
}
