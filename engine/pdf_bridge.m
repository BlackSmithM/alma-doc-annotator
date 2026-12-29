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

// Initial open: ONLY renders Page 1 at ultra-crisp 2200px + lightweight thumbnails for fast first-paint!
int32_t doc_pdf_init(const char *pdf_path_c, const char *cache_dir_c, const char *out_json_c, int32_t max_pages) {
    @autoreleasepool {
        if (!pdf_path_c || !cache_dir_c || !out_json_c) return -1;
        NSString *pdfPath = [NSString stringWithUTF8String:pdf_path_c];
        NSString *cacheDir = [NSString stringWithUTF8String:cache_dir_c];
        NSString *outJson = [NSString stringWithUTF8String:out_json_c];

        [[NSFileManager defaultManager] createDirectoryAtPath:cacheDir withIntermediateDirectories:YES attributes:nil error:nil];

        NSURL *url = [NSURL fileURLWithPath:pdfPath];
        PDFDocument *doc = [[PDFDocument alloc] initWithURL:url];
        if (!doc) return -10;

        NSInteger totalPages = (NSInteger)doc.pageCount;
        NSInteger limit = max_pages > 0 ? MIN(totalPages, (NSInteger)max_pages) : totalPages;

        NSMutableArray<NSDictionary *> *pagesArr = [NSMutableArray arrayWithCapacity:limit];
        NSString *firstPageImgUri = @"";

        for (NSInteger i = 0; i < limit; i++) {
            NSInteger pageNum = i + 1;
            PDFPage *page = [doc pageAtIndex:(NSUInteger)i];
            NSRect bounds = [page boundsForBox:kPDFDisplayBoxCropBox];
            if (bounds.size.width <= 0 || bounds.size.height <= 0) {
                bounds = [page boundsForBox:kPDFDisplayBoxMediaBox];
            }

            // Cached tiny thumbnail (~160px wide, ~3-5ms per page on Apple Silicon)
            NSString *thumbFile = [cacheDir stringByAppendingPathComponent:[NSString stringWithFormat:@"thumb_%ld.jpg", (long)pageNum]];
            NSData *thumbData = [[NSFileManager defaultManager] fileExistsAtPath:thumbFile]
                ? [NSData dataWithContentsOfFile:thumbFile]
                : nil;
            if (!thumbData || thumbData.length == 0) {
                thumbData = renderPageToJpegData(page, 160.0, 0.65);
                if (thumbData) [thumbData writeToFile:thumbFile atomically:YES];
            }
            NSString *thumbUri = thumbData
                ? [@"data:image/jpeg;base64," stringByAppendingString:[thumbData base64EncodedStringWithOptions:0]]
                : @"";

            NSArray<NSDictionary *> *blocks = @[];
            if (pageNum == 1) {
                // First-page priority: render high-res 2200px JPEG + text blocks ONLY for page 1!
                NSString *pageFile = [cacheDir stringByAppendingPathComponent:@"page_1.jpg"];
                NSData *hiData = [[NSFileManager defaultManager] fileExistsAtPath:pageFile]
                    ? [NSData dataWithContentsOfFile:pageFile]
                    : nil;
                if (!hiData || hiData.length == 0) {
                    hiData = renderPageToJpegData(page, 2200.0, 0.90);
                    if (hiData) [hiData writeToFile:pageFile atomically:YES];
                }
                if (hiData) {
                    firstPageImgUri = [@"data:image/jpeg;base64," stringByAppendingString:[hiData base64EncodedStringWithOptions:0]];
                }
                blocks = extractTextBlocks(page, 1);
                NSString *blkFile = [cacheDir stringByAppendingPathComponent:@"page_1_blocks.json"];
                NSData *blkJson = [NSJSONSerialization dataWithJSONObject:blocks options:0 error:nil];
                if (blkJson) [blkJson writeToFile:blkFile atomically:YES];
            }

            [pagesArr addObject:@{
                @"page": @(pageNum),
                @"width": @(round(bounds.size.width * 10.0) / 10.0),
                @"height": @(round(bounds.size.height * 10.0) / 10.0),
                @"thumb": thumbUri,
                @"blocks": blocks,
                @"blocksLoaded": @(pageNum == 1),
            }];
        }

        NSDictionary *result = @{
            @"totalPages": @(totalPages),
            @"truncated": @(totalPages > limit),
            @"pdfPath": pdfPath,
            @"cacheDir": cacheDir,
            @"firstPageImage": firstPageImgUri,
            @"pages": pagesArr,
        };
        return writeJsonDict(result, outJson);
    }
}

// On-demand single-page render: called when user flips to page N!
int32_t doc_pdf_render_page(const char *pdf_path_c, const char *cache_dir_c, int32_t page_num, const char *out_json_c) {
    @autoreleasepool {
        if (!pdf_path_c || !cache_dir_c || !out_json_c || page_num < 1) return -1;
        NSString *pdfPath = [NSString stringWithUTF8String:pdf_path_c];
        NSString *cacheDir = [NSString stringWithUTF8String:cache_dir_c];
        NSString *outJson = [NSString stringWithUTF8String:out_json_c];

        [[NSFileManager defaultManager] createDirectoryAtPath:cacheDir withIntermediateDirectories:YES attributes:nil error:nil];

        NSString *pageFile = [cacheDir stringByAppendingPathComponent:[NSString stringWithFormat:@"page_%d.jpg", page_num]];
        NSString *blkFile = [cacheDir stringByAppendingPathComponent:[NSString stringWithFormat:@"page_%d_blocks.json", page_num]];

        NSData *hiData = [[NSFileManager defaultManager] fileExistsAtPath:pageFile]
            ? [NSData dataWithContentsOfFile:pageFile]
            : nil;
        NSArray *blocks = nil;
        if ([[NSFileManager defaultManager] fileExistsAtPath:blkFile]) {
            NSData *bd = [NSData dataWithContentsOfFile:blkFile];
            if (bd) blocks = [NSJSONSerialization JSONObjectWithData:bd options:0 error:nil];
        }

        if (!hiData || hiData.length == 0 || !blocks) {
            NSURL *url = [NSURL fileURLWithPath:pdfPath];
            PDFDocument *doc = [[PDFDocument alloc] initWithURL:url];
            if (!doc || (NSUInteger)(page_num - 1) >= doc.pageCount) return -10;
            PDFPage *page = [doc pageAtIndex:(NSUInteger)(page_num - 1)];

            if (!hiData || hiData.length == 0) {
                hiData = renderPageToJpegData(page, 2200.0, 0.90);
                if (hiData) [hiData writeToFile:pageFile atomically:YES];
            }
            if (!blocks) {
                blocks = extractTextBlocks(page, page_num);
                NSData *blkJson = [NSJSONSerialization dataWithJSONObject:blocks options:0 error:nil];
                if (blkJson) [blkJson writeToFile:blkFile atomically:YES];
            }
        }

        NSString *imgUri = hiData
            ? [@"data:image/jpeg;base64," stringByAppendingString:[hiData base64EncodedStringWithOptions:0]]
            : @"";

        NSDictionary *result = @{
            @"ok": @YES,
            @"page": @(page_num),
            @"image": imgUri,
            @"blocks": blocks ?: @[],
        };
        return writeJsonDict(result, outJson);
    }
}
